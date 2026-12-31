import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';

import { ApiError } from '../api/client';
import { useDialog } from './Dialog';
import { EmptyState, Button, ErrorBanner } from './ui';
import { Icon } from './Icon';
import { SearchInput } from './SearchInput';
import { Text } from './Text';
import { useSettings } from '../state/SettingsContext';
import { setStackDraft } from '../state/stackDraft';
import type { DockhandTemplate, TemplateSource } from '../types';
import { suggestStackName } from '../utils/templates';
import { alpha, radius } from '../theme';
import type { Palette } from '../theme/palettes';
import { useTheme, useThemedStyles } from '../theme/styles';

function TemplateLogo({ uri, color }: { uri: string; color: string }) {
  const [failed, setFailed] = useState(false);
  const styles = useThemedStyles(makeStyles);
  if (!uri || failed) {
    return (
      <View style={styles.logoFallback}>
        <Icon name="cube" size={20} color={color} />
      </View>
    );
  }
  return <Image source={{ uri }} style={styles.logo} onError={() => setFailed(true)} />;
}

export function TemplatesPanel() {
  const { client, t } = useSettings();
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const dialog = useDialog();

  const [tab, setTab] = useState<'browse' | 'sources'>('browse');
  const [templates, setTemplates] = useState<DockhandTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [source, setSource] = useState('');
  const [deployingId, setDeployingId] = useState<string | null>(null);

  const [sources, setSources] = useState<TemplateSource[]>([]);
  const [sourcesLoaded, setSourcesLoaded] = useState(false);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [sourcesRefreshing, setSourcesRefreshing] = useState(false);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [sourceBusyId, setSourceBusyId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const templateErrorMessage = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
        return t('templates_unavailable');
      }
      return e instanceof Error ? e.message : String(e);
    },
    [t],
  );

  const loadTemplates = useCallback(
    async (mode: 'init' | 'refresh' = 'init') => {
      if (!client) return;
      if (mode === 'init') setLoading(true);
      else setRefreshing(true);
      try {
        const list = await client.getTemplates();
        setTemplates(list);
        setError(null);
      } catch (e) {
        setError(templateErrorMessage(e));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [client, templateErrorMessage],
  );

  useEffect(() => {
    const timer = setTimeout(() => void loadTemplates('init'), 0);
    return () => clearTimeout(timer);
  }, [loadTemplates]);

  const loadSources = useCallback(
    async (mode: 'init' | 'refresh' = 'init') => {
      if (!client) return;
      if (mode === 'init') setSourcesLoading(true);
      else setSourcesRefreshing(true);
      try {
        const list = await client.getTemplateSources();
        setSources(list);
        setSourcesLoaded(true);
        setSourcesError(null);
      } catch (e) {
        setSourcesError(templateErrorMessage(e));
        setSourcesLoaded(true);
      } finally {
        setSourcesLoading(false);
        setSourcesRefreshing(false);
      }
    },
    [client, templateErrorMessage],
  );

  useEffect(() => {
    if (tab !== 'sources' || sourcesLoaded) return;
    const timer = setTimeout(() => void loadSources('init'), 0);
    return () => clearTimeout(timer);
  }, [tab, sourcesLoaded, loadSources]);

  const categories = useMemo(
    () => [...new Set(templates.flatMap((item) => item.categories))].sort((a, b) => a.localeCompare(b)),
    [templates],
  );
  const templateSources = useMemo(
    () => [...new Set(templates.map((item) => item.source))].sort((a, b) => a.localeCompare(b)),
    [templates],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return templates.filter((item) => {
      if (category && !item.categories.includes(category)) return false;
      if (source && item.source !== source) return false;
      if (!q) return true;
      return [item.title, item.description, item.source, item.categories.join(' ')]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [templates, query, category, source]);

  async function deployTemplate(template: DockhandTemplate) {
    if (!client || deployingId) return;
    setDeployingId(template.id);
    try {
      const compose = await client.getTemplateCompose(template);
      setStackDraft({
        name: suggestStackName(template.title),
        compose,
        envVars: [],
        sourceLabel: `${template.title} · ${template.source}`,
      });
      router.push('/create-stack');
    } catch (e) {
      dialog.alert({
        title: t('actionFailed'),
        message: e instanceof Error ? e.message : t('templates_composeFailed'),
        tone: 'error',
      });
    } finally {
      setDeployingId(null);
    }
  }

  async function openLink(url: string) {
    if (!/^https?:\/\//i.test(url)) return;
    try {
      await Linking.openURL(url);
    } catch {
      dialog.alert({ title: t('actionFailed'), message: url, tone: 'error' });
    }
  }

  async function toggleSource(target: TemplateSource, enabled: boolean) {
    if (!client) return;
    setSourceBusyId(target.id);
    setSources((prev) => prev.map((s) => (s.id === target.id ? { ...s, enabled } : s)));
    try {
      await client.updateTemplateSource(target.id, { enabled });
      void loadTemplates('refresh');
    } catch (e) {
      setSources((prev) => prev.map((s) => (s.id === target.id ? { ...s, enabled: target.enabled } : s)));
      dialog.alert({
        title: t('actionFailed'),
        message: e instanceof Error ? e.message : t('templates_sourceToggleFailed'),
        tone: 'error',
      });
    } finally {
      setSourceBusyId(null);
    }
  }

  function confirmDeleteSource(target: TemplateSource) {
    dialog.confirm({
      title: t('templates_sourcesDeleteTitle'),
      message: t('templates_sourcesDeleteMessage', { name: target.name }),
      confirmLabel: t('templates_sourcesDelete'),
      destructive: true,
      onConfirm: () => void removeSource(target),
    });
  }

  async function removeSource(target: TemplateSource) {
    if (!client) return;
    setSourceBusyId(target.id);
    try {
      await client.deleteTemplateSource(target.id);
      setSources((prev) => prev.filter((s) => s.id !== target.id));
      void loadTemplates('refresh');
    } catch (e) {
      dialog.alert({
        title: t('actionFailed'),
        message: e instanceof Error ? e.message : t('templates_sourceDeleteFailed'),
        tone: 'error',
      });
    } finally {
      setSourceBusyId(null);
    }
  }

  async function addSource() {
    if (!client) return;
    const name = newName.trim();
    const url = newUrl.trim();
    if (!name || !url) {
      setAddError(t('templates_sourceRequired'));
      return;
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('scheme');
    } catch {
      setAddError(t('templates_sourceUrlInvalid'));
      return;
    }
    setAddBusy(true);
    setAddError(null);
    try {
      const added = await client.addTemplateSource(name, url);
      setSources((prev) => [...prev, added]);
      setNewName('');
      setNewUrl('');
      setAdding(false);
      void loadTemplates('refresh');
    } catch (e) {
      setAddError(e instanceof Error ? e.message : t('templates_sourceAddFailed'));
    } finally {
      setAddBusy(false);
    }
  }

  function renderTemplate({ item }: { item: DockhandTemplate }) {
    const isStack = item.type === 'stack';
    return (
      <View style={styles.card}>
        <Pressable
          onPress={() => void deployTemplate(item)}
          style={({ pressed }) => [styles.cardBody, pressed && { opacity: 0.75 }]}
          accessibilityRole="button"
          accessibilityLabel={item.title}
          testID={`template-${item.id}`}
        >
          <View style={styles.cardHeader}>
            <TemplateLogo uri={item.logo} color={colors.accent} />
            <View style={styles.cardTitleWrap}>
              <Text style={styles.cardTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={styles.cardMeta} numberOfLines={1}>
                {item.source} · {isStack ? t('templates_typeStack') : t('templates_typeContainer')}
              </Text>
            </View>
            {deployingId === item.id ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Icon name="download" size={17} color={colors.accent} />
            )}
          </View>
          {item.description ? (
            <Text style={styles.cardDescription} numberOfLines={2}>
              {item.description}
            </Text>
          ) : null}
          {item.categories.length > 0 ? (
            <Text style={styles.cardCategories} numberOfLines={1}>
              {item.categories.join(' · ')}
            </Text>
          ) : null}
          {item.note ? (
            <Text style={styles.cardNote} numberOfLines={2}>
              {item.note}
            </Text>
          ) : null}
        </Pressable>
        {item.projectUrl || item.detailsUrl ? (
          <View style={styles.cardActions}>
            {item.projectUrl ? (
              <Button
                label={t('templates_project')}
                icon="github"
                small
                variant="secondary"
                onPress={() => void openLink(item.projectUrl!)}
              />
            ) : null}
            {item.detailsUrl ? (
              <Button
                label={t('templates_details')}
                icon="info"
                small
                variant="secondary"
                onPress={() => void openLink(item.detailsUrl!)}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    );
  }

  const browse = (
    <>
      <SearchInput
        value={query}
        onChangeText={setQuery}
        placeholder={t('templates_search')}
        testID="templates-search"
      />
      {categories.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Button
            label={t('templates_allCategories')}
            small
            variant={category === '' ? 'primary' : 'secondary'}
            onPress={() => setCategory('')}
          />
          {categories.map((item) => (
            <Button
              key={item}
              label={item}
              small
              variant={category === item ? 'primary' : 'secondary'}
              onPress={() => setCategory(category === item ? '' : item)}
            />
          ))}
        </ScrollView>
      ) : null}
      {templateSources.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Button
            label={t('templates_allSources')}
            small
            variant={source === '' ? 'primary' : 'secondary'}
            onPress={() => setSource('')}
          />
          {templateSources.map((item) => (
            <Button
              key={item}
              label={item}
              small
              variant={source === item ? 'primary' : 'secondary'}
              onPress={() => setSource(source === item ? '' : item)}
            />
          ))}
        </ScrollView>
      ) : null}
      {error ? <ErrorBanner message={error} onRetry={() => void loadTemplates('refresh')} /> : null}
      {loading && templates.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.muted}>{t('list_loading')}</Text>
        </View>
      ) : (
        <FlatList
          style={styles.listView}
          data={filtered}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadTemplates('refresh')}
              tintColor={colors.accent}
            />
          }
          ListEmptyComponent={
            error ? null : (
              <EmptyState
                title={templates.length === 0 ? t('templates_empty') : t('search_noResults')}
                hint={templates.length === 0 ? t('templates_emptyHint') : t('templates_empty')}
                icon="layers"
              />
            )
          }
          renderItem={renderTemplate}
        />
      )}
    </>
  );

  const sourcesView = (
    <ScrollView
      style={styles.listView}
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={sourcesRefreshing}
          onRefresh={() => void loadSources('refresh')}
          tintColor={colors.accent}
        />
      }
    >
      <Text style={styles.hint}>{t('templates_sourcesHint')}</Text>
      {sourcesError ? <ErrorBanner message={sourcesError} onRetry={() => void loadSources('refresh')} /> : null}
      {sourcesLoading && sources.length === 0 ? (
        <Text style={styles.muted}>{t('list_loading')}</Text>
      ) : sources.length === 0 ? (
        <EmptyState title={t('templates_sourcesEmpty')} icon="list" />
      ) : (
        sources.map((item) => (
          <View key={item.id} style={styles.sourceCard}>
            <View style={styles.sourceRow}>
              <View style={styles.sourceInfo}>
                <View style={styles.sourceTitleRow}>
                  <Text style={styles.sourceName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>
                      {item.builtin ? t('templates_sourcesBuiltin') : t('templates_sourcesCustom')}
                    </Text>
                  </View>
                </View>
                <Text style={styles.sourceUrl} numberOfLines={1}>
                  {item.url}
                </Text>
              </View>
              <Switch
                value={item.enabled}
                onValueChange={(v) => void toggleSource(item, v)}
                disabled={sourceBusyId === item.id}
                trackColor={{ false: colors.border, true: colors.accent }}
                thumbColor="#fff"
              />
            </View>
            {!item.builtin ? (
              <View style={styles.sourceActions}>
                <Button
                  label={t('templates_sourcesDelete')}
                  icon="trash"
                  small
                  variant="danger"
                  loading={sourceBusyId === item.id}
                  disabled={sourceBusyId === item.id}
                  onPress={() => confirmDeleteSource(item)}
                />
              </View>
            ) : null}
          </View>
        ))
      )}

      {adding ? (
        <View style={styles.addCard}>
          <Text style={styles.addLabel}>{t('templates_sourcesName')}</Text>
          <TextInput
            style={styles.addInput}
            value={newName}
            onChangeText={setNewName}
            placeholder="My templates"
            placeholderTextColor={colors.textDim}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Text style={styles.addLabel}>{t('templates_sourcesUrl')}</Text>
          <TextInput
            style={styles.addInput}
            value={newUrl}
            onChangeText={setNewUrl}
            placeholder="https://example.com/templates.json"
            placeholderTextColor={colors.textDim}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
          />
          {addError ? <Text style={styles.addError}>{addError}</Text> : null}
          <View style={styles.addActions}>
            <Button
              label={t('common_cancel')}
              variant="secondary"
              small
              disabled={addBusy}
              onPress={() => {
                setAdding(false);
                setAddError(null);
              }}
            />
            <Button
              label={t('templates_sourcesAdd')}
              icon="plus"
              small
              loading={addBusy}
              disabled={addBusy}
              onPress={() => void addSource()}
            />
          </View>
        </View>
      ) : (
        <Button
          label={t('templates_sourcesAdd')}
          icon="plus"
          small
          variant="secondary"
          onPress={() => {
            setAdding(true);
            setAddError(null);
          }}
          style={styles.addButton}
        />
      )}
    </ScrollView>
  );

  return (
    <View style={styles.root}>
      <View style={styles.subTabs}>
        <Button
          label={t('templates_tabBrowse')}
          icon="layers"
          small
          variant={tab === 'browse' ? 'primary' : 'secondary'}
          onPress={() => setTab('browse')}
          style={styles.subTabButton}
          testID="templates-tab-browse"
        />
        <Button
          label={t('templates_tabSources')}
          icon="list"
          small
          variant={tab === 'sources' ? 'primary' : 'secondary'}
          onPress={() => setTab('sources')}
          style={styles.subTabButton}
          testID="templates-tab-sources"
        />
      </View>
      {tab === 'browse' ? browse : sourcesView}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    root: { flex: 1, minHeight: 0 },
    center: { paddingTop: 40, alignItems: 'center' },
    muted: { color: colors.textDim },
    subTabs: {
      flexDirection: 'row',
      gap: 8,
      paddingHorizontal: 16,
      paddingTop: 6,
      paddingBottom: 2,
    },
    subTabButton: { flex: 1 },
    chips: { gap: 6, paddingHorizontal: 16, paddingTop: 8 },
    listView: { flex: 1, minHeight: 0 },
    list: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 32, gap: 10 },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.lg,
      overflow: 'hidden',
    },
    cardBody: { padding: 12, gap: 6 },
    cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    logo: { width: 42, height: 42, borderRadius: radius.sm, backgroundColor: colors.surfaceAlt },
    logoFallback: {
      width: 42,
      height: 42,
      borderRadius: radius.sm,
      backgroundColor: colors.surfaceAlt,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cardTitleWrap: { flex: 1, minWidth: 0 },
    cardTitle: { color: colors.text, fontSize: 15, fontWeight: '800' },
    cardMeta: { color: colors.textDim, fontSize: 11, marginTop: 2 },
    cardDescription: { color: colors.text, fontSize: 13, lineHeight: 18 },
    cardCategories: { color: colors.accent, fontSize: 11 },
    cardNote: { color: colors.textMuted, fontSize: 11, lineHeight: 16 },
    cardActions: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingBottom: 12 },
    hint: { color: colors.textDim, fontSize: 12, lineHeight: 18, marginBottom: 4 },
    sourceCard: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.lg,
      padding: 12,
      gap: 8,
    },
    sourceRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    sourceInfo: { flex: 1, minWidth: 0 },
    sourceTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    sourceName: { color: colors.text, fontSize: 14, fontWeight: '700', flexShrink: 1 },
    badge: {
      borderWidth: 1,
      borderColor: alpha(colors.accent, 0.5),
      backgroundColor: alpha(colors.accent, 0.1),
      borderRadius: radius.sm,
      paddingHorizontal: 5,
      paddingVertical: 1,
    },
    badgeText: { color: colors.accent, fontSize: 9, fontWeight: '700' },
    sourceUrl: { color: colors.textDim, fontSize: 11, marginTop: 3 },
    sourceActions: { flexDirection: 'row', justifyContent: 'flex-end' },
    addButton: { alignSelf: 'flex-start', marginTop: 2 },
    addCard: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.lg,
      padding: 12,
      gap: 6,
    },
    addLabel: { color: colors.text, fontSize: 12, fontWeight: '700' },
    addInput: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.md,
      color: colors.text,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 13,
    },
    addError: { color: colors.red, fontSize: 12 },
    addActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4 },
  });
