import React, { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Redirect, Stack, useRouter } from 'expo-router';
import { useDialog } from '../components/Dialog';
import { Button, ErrorBanner } from '../components/ui';
import { CodeEditor } from '../components/CodeEditor';
import { loadGithubCompose, lookupGithubRepo, type GithubRepoLookup } from '../api/github';
import { Icon } from '../components/Icon';
import { Text } from '../components/Text';
import { takeStackDraft } from '../state/stackDraft';
import { suggestStackName } from '../utils/templates';
import { useSettings } from '../state/SettingsContext';
import { radius } from '../theme';
import type { Palette } from '../theme/palettes';
import { useTheme, useThemedStyles } from '../theme/styles';

export default function CreateStackScreen() {
  const { client, status, t } = useSettings();
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const dialog = useDialog();
  const scrollRef = useRef<ScrollView>(null);
  const envRowY = useRef<Record<number, number>>({});
  const envSectionY = useRef(0);
  const [initialDraft] = useState(() => takeStackDraft());
  const [name, setName] = useState(initialDraft?.name ?? '');
  const [compose, setCompose] = useState(initialDraft?.compose ?? '');
  const [start, setStart] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [envVars, setEnvVars] = useState<{ key: string; value: string; isSecret: boolean }[]>(
    initialDraft?.envVars ?? [],
  );
  const [sourceLabel, setSourceLabel] = useState<string | null>(initialDraft?.sourceLabel ?? null);
  const [githubOpen, setGithubOpen] = useState(false);
  const [githubUrl, setGithubUrl] = useState('');
  const [githubBusy, setGithubBusy] = useState(false);
  const [githubError, setGithubError] = useState<string | null>(null);
  const [githubChoices, setGithubChoices] = useState<{ lookup: GithubRepoLookup; paths: string[] } | null>(null);

  function resetGithubDialog() {
    setGithubOpen(false);
    setGithubError(null);
    setGithubChoices(null);
  }

  function applyGithubResult(lookup: GithubRepoLookup, result: { compose: string; envVars: { key: string; value: string; isSecret: boolean }[] }) {
    setName(suggestStackName(lookup.name));
    setCompose(result.compose);
    setEnvVars(result.envVars);
    setSourceLabel(`github.com/${lookup.owner}/${lookup.repo}`);
    setGithubUrl('');
    setGithubError(null);
    setGithubChoices(null);
    setGithubOpen(false);
  }

  async function lookupGithub() {
    if (githubBusy) return;
    const url = githubUrl.trim();
    if (!url) {
      setGithubError(t('github_invalidUrl'));
      return;
    }
    setGithubBusy(true);
    setGithubError(null);
    setGithubChoices(null);
    try {
      const lookup = await lookupGithubRepo(url);
      if (!lookup.preferred) {
        setGithubChoices({ lookup, paths: lookup.composePaths });
        return;
      }
      const result = await loadGithubCompose(lookup, lookup.preferred);
      applyGithubResult(lookup, result);
    } catch (e) {
      setGithubError(e instanceof Error ? e.message : t('github_importFailed'));
    } finally {
      setGithubBusy(false);
    }
  }

  async function importGithubChoice(path: string) {
    if (!githubChoices || githubBusy) return;
    setGithubBusy(true);
    setGithubError(null);
    try {
      const result = await loadGithubCompose(githubChoices.lookup, path);
      applyGithubResult(githubChoices.lookup, result);
    } catch (e) {
      setGithubError(e instanceof Error ? e.message : t('github_importFailed'));
    } finally {
      setGithubBusy(false);
    }
  }

  function addEnvVar() {
    setEnvVars((prev) => [...prev, { key: '', value: '', isSecret: false }]);
  }

  function updateEnvVar(index: number, field: 'key' | 'value' | 'isSecret', val: string | boolean) {
    setEnvVars((prev) => prev.map((ev, i) => (i === index ? { ...ev, [field]: val } : ev)));
  }

  function removeEnvVar(index: number) {
    setEnvVars((prev) => prev.filter((_, i) => i !== index));
  }

  function scrollToEnvRow(index: number) {
    const rowY = envRowY.current[index];
    if (rowY === undefined) return;
    const y = envSectionY.current + rowY;
    setTimeout(() => {
      scrollRef.current?.scrollTo({ y: Math.max(0, y - 70), animated: true });
    }, 220);
  }

  if (status === 'disconnected') {
    return <Redirect href="/connect" />;
  }

  async function onCreate() {
    if (!client) return;
    if (!name.trim()) {
      setError(t('stack_nameHint'));
      return;
    }
    if (!compose.trim()) {
      setError(t('stack_composeHint'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const vars = envVars
        .filter((ev) => ev.key.trim().length > 0)
        .map((ev) => ({ key: ev.key.trim(), value: ev.value, isSecret: ev.isSecret }));
      await client.createStack(name.trim(), compose, start, vars);
      dialog.alert({
        title: t('stack_created'),
        message: name.trim(),
        tone: 'success',
        onClose: () => router.back(),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 0}
    >
      <ScrollView
        ref={scrollRef}
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        automaticallyAdjustKeyboardInsets
      >
      <Stack.Screen options={{ title: t('stack_createTitle') }} />

      {sourceLabel ? (
        <View style={styles.sourceBanner}>
          <Icon name="github" size={15} color={colors.accent} />
          <Text style={styles.sourceBannerText}>{t('stack_fromSource', { source: sourceLabel })}</Text>
        </View>
      ) : null}

      <Button
        label={t('github_import')}
        icon="github"
        small
        variant="secondary"
        onPress={() => {
          setGithubError(null);
          setGithubChoices(null);
          setGithubOpen(true);
        }}
        style={styles.importButton}
        testID="github-import"
      />

      <View style={styles.field}>
        <Text style={styles.label}>{t('stack_name')}</Text>
        <View style={styles.inputWrap}>
          <Icon name="tag" size={17} color={colors.textDim} style={styles.inputIcon} />
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder="my-stack"
            placeholderTextColor={colors.textDim}
            autoCapitalize="none"
            autoCorrect={false}
            testID="stack-name"
          />
        </View>
        <Text style={styles.hint}>{t('stack_nameHint')}</Text>
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>{t('stack_compose')}</Text>
        <CodeEditor
          value={compose}
          onChangeText={setCompose}
          language="yaml"
          height={260}
          placeholder={'services:\n  web:\n    image: nginx:latest\n    ports:\n      - "8080:80"'}
          testID="stack-compose"
        />
        <Text style={styles.hint}>{t('stack_composeHint')}</Text>
      </View>

      <View
        style={styles.field}
        onLayout={(e) => {
          envSectionY.current = e.nativeEvent.layout.y;
        }}
      >
        <Text style={styles.label}>{t('stack_envVars')}</Text>
        {envVars.map((ev, idx) => (
          <View
            key={idx}
            style={styles.envRow}
            onLayout={(e) => {
              envRowY.current[idx] = e.nativeEvent.layout.y;
            }}
          >
            <View style={styles.envInputWrap}>
              <Icon name="key" size={15} color={colors.textDim} style={styles.envInputIcon} />
              <TextInput
                style={[styles.input, styles.envInput]}
                value={ev.key}
                onChangeText={(v) => updateEnvVar(idx, 'key', v)}
                onFocus={() => scrollToEnvRow(idx)}
                placeholder={t('stack_envKey')}
                placeholderTextColor={colors.textDim}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>
            <View style={styles.envInputWrap}>
              <Icon name={ev.isSecret ? 'lock' : 'lockOpen'} size={15} color={colors.textDim} style={styles.envInputIcon} />
              <TextInput
                style={[styles.input, styles.envInput]}
                value={ev.value}
                onChangeText={(v) => updateEnvVar(idx, 'value', v)}
                onFocus={() => scrollToEnvRow(idx)}
                placeholder={t('stack_envValue')}
                placeholderTextColor={colors.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry={ev.isSecret}
              />
            </View>
            <TouchableOpacity onPress={() => updateEnvVar(idx, 'isSecret', !ev.isSecret)} style={styles.secretToggle}>
              <Icon name={ev.isSecret ? 'lockOpen' : 'lock'} size={16} color={colors.accent} />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => removeEnvVar(idx)} style={styles.removeBtn}>
              <Icon name="trash" size={16} color={colors.red} />
            </TouchableOpacity>
          </View>
        ))}
        <Button
          label={t('stack_addEnvVar')}
          icon="plus"
          variant="secondary"
          small
          onPress={addEnvVar}
          style={{ marginTop: 6 }}
        />
      </View>

      <View style={styles.toggleRow}>
        <View style={styles.toggleLabelWrap}>
          <Icon name="play" size={18} color={colors.accent} />
          <Text style={styles.toggleLabel}>{t('stack_startNow')}</Text>
        </View>
        <Switch
          value={start}
          onValueChange={setStart}
          trackColor={{ false: colors.border, true: colors.accent }}
          thumbColor="#fff"
        />
      </View>

      {error ? <ErrorBanner message={error} /> : null}

      <Button
        label={busy ? t('connect_connecting') : t('stack_createButton')}
        icon="plus"
        loading={busy}
        onPress={() => void onCreate()}
        style={{ marginTop: 16 }}
        testID="stack-create-button"
      />
      </ScrollView>

      <Modal
        visible={githubOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!githubBusy) resetGithubDialog();
        }}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => {
            if (!githubBusy) resetGithubDialog();
          }}
        >
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <Text style={styles.modalTitle}>{t('github_importTitle')}</Text>
            <Text style={styles.modalHint}>{t('github_importHint')}</Text>
            <TextInput
              style={styles.modalInput}
              value={githubUrl}
              onChangeText={setGithubUrl}
              placeholder={t('github_urlPlaceholder')}
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              editable={!githubBusy}
              onSubmitEditing={() => void lookupGithub()}
              testID="github-url"
            />
            {githubChoices ? (
              <View style={styles.modalChoices}>
                <Text style={styles.modalHint}>{t('github_chooseHint')}</Text>
                {githubChoices.paths.map((path) => (
                  <Button
                    key={path}
                    label={path}
                    small
                    variant="secondary"
                    disabled={githubBusy}
                    onPress={() => void importGithubChoice(path)}
                  />
                ))}
              </View>
            ) : null}
            {githubError ? <Text style={styles.modalError}>{githubError}</Text> : null}
            <View style={styles.modalActions}>
              <Button
                label={t('common_cancel')}
                variant="secondary"
                small
                disabled={githubBusy}
                onPress={resetGithubDialog}
              />
              <Button
                label={githubBusy ? t('github_loading') : t('github_find')}
                icon="github"
                small
                loading={githubBusy}
                disabled={githubBusy}
                onPress={() => void lookupGithub()}
                testID="github-find"
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, paddingBottom: 340 },
  field: { marginTop: 16 },
  label: { color: colors.text, fontSize: 13, fontWeight: '700', marginBottom: 4 },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 14,
  },
  inputIcon: { marginRight: 10 },
  input: {
    flex: 1,
    color: colors.text,
    paddingVertical: 12,
    fontSize: 15,
  },
  composeInput: {
    minHeight: 200,
    fontFamily: 'monospace',
    fontSize: 13,
  },
  hint: { color: colors.textDim, fontSize: 12, lineHeight: 18, marginTop: 6 },
  envRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
  },
  envInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 12,
  },
  envInputIcon: { marginRight: 8 },
  envInput: {
    flex: 1,
    color: colors.text,
    paddingVertical: 8,
    fontSize: 13,
  },
  secretToggle: { paddingHorizontal: 6, paddingVertical: 8 },
  removeBtn: { paddingHorizontal: 8, paddingVertical: 8 },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 16,
    paddingVertical: 8,
  },
  toggleLabelWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  toggleLabel: { color: colors.text, fontSize: 15, fontWeight: '600' },
  sourceBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  sourceBannerText: { color: colors.textDim, fontSize: 12, flex: 1 },
  importButton: { alignSelf: 'flex-start', marginTop: 10 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 18,
    gap: 10,
  },
  modalTitle: { color: colors.text, fontSize: 18, fontWeight: '800' },
  modalHint: { color: colors.textDim, fontSize: 12, lineHeight: 18 },
  modalInput: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    color: colors.text,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
  },
  modalChoices: { gap: 8 },
  modalError: { color: colors.red, fontSize: 12, lineHeight: 18 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4 },
});