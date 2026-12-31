import React, { useCallback, useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  View,
} from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ApiError } from '../api/client';
import { useDialog } from '../components/Dialog';
import { Button, ErrorBanner } from '../components/ui';
import { Icon } from '../components/Icon';
import { Text } from '../components/Text';
import { useSettings } from '../state/SettingsContext';
import { radius } from '../theme';
import type { Palette } from '../theme/palettes';
import { useTheme, useThemedStyles } from '../theme/styles';

export default function EditStackScreen() {
  const { client, t } = useSettings();
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const dialog = useDialog();
  const params = useLocalSearchParams<{ name?: string | string[] }>();
  const name = Array.isArray(params.name) ? params.name[0] : params.name ?? '';

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [compose, setCompose] = useState('');
  const [composeHash, setComposeHash] = useState<string | null>(null);
  const [envRaw, setEnvRaw] = useState('');
  const [loadedEnvRaw, setLoadedEnvRaw] = useState('');
  const [envHash, setEnvHash] = useState<string | null>(null);
  const [redeploy, setRedeploy] = useState(true);

  const load = useCallback(async () => {
    if (!client || !name) {
      setError(t('stack_editLoadFailed'));
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [composeInfo, envInfo] = await Promise.all([
        client.getStackCompose(name),
        client.getStackEnvRawFile(name).catch(() => ({ content: '', hash: null, noEnvFile: true })),
      ]);
      setCompose(composeInfo.content);
      setComposeHash(composeInfo.hash);
      setEnvRaw(envInfo.content);
      setLoadedEnvRaw(envInfo.content);
      setEnvHash(envInfo.hash);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('stack_editLoadFailed'));
    } finally {
      setLoading(false);
    }
  }, [client, name, t]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function onSave() {
    if (!client || !name) return;
    if (!compose.trim()) {
      setError(t('stack_composeHint'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const nextComposeHash = await client.saveStackCompose(name, compose, { expectedHash: composeHash });
      setComposeHash(nextComposeHash);
      if (envRaw !== loadedEnvRaw) {
        const nextEnvHash = await client.saveStackEnvRaw(name, envRaw, { expectedHash: envHash });
        setEnvHash(nextEnvHash);
        setLoadedEnvRaw(envRaw);
      }
      if (redeploy) {
        try {
          await client.deployStack(name);
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          setError(t('stack_editDeployFailed', { message }));
          return;
        }
      }
      dialog.alert({
        title: t('stack_editSaved'),
        message: t('stack_editSavedMessage'),
        tone: 'success',
        onClose: () => router.back(),
      });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setError(t('stack_editConflict'));
      } else {
        setError(e instanceof Error ? e.message : t('stack_editFailed'));
      }
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <View style={[styles.flex, styles.center]}>
        <Stack.Screen options={{ title: t('stack_editTitle') }} />
        <Text style={styles.muted}>{t('stack_editLoading')}</Text>
      </View>
    );
  }

  if (error && compose === '' && composeHash === null) {
    return (
      <View style={styles.flex}>
        <Stack.Screen options={{ title: t('stack_editTitle') }} />
        <ErrorBanner message={error} onRetry={() => void load()} />
        <View style={styles.reloadWrap}>
          <Button label={t('stack_editReload')} icon="refresh" variant="secondary" onPress={() => void load()} />
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 0}
    >
      <Stack.Screen options={{ title: t('stack_editTitle') }} />
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        automaticallyAdjustKeyboardInsets
      >
        <View style={styles.stackRow}>
          <Icon name="layers" size={16} color={colors.accent} />
          <Text style={styles.stackName} numberOfLines={1}>
            {name}
          </Text>
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>{t('stack_compose')}</Text>
          <View style={styles.inputWrap}>
            <TextInput
              style={[styles.input, styles.composeInput]}
              value={compose}
              onChangeText={setCompose}
              placeholder={t('stack_composeHint')}
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              multiline
              textAlignVertical="top"
              testID="edit-stack-compose"
            />
          </View>
          <Text style={styles.hint}>{t('stack_composeHint')}</Text>
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>{t('stack_editEnvRaw')}</Text>
          <View style={styles.inputWrap}>
            <TextInput
              style={[styles.input, styles.envInput]}
              value={envRaw}
              onChangeText={setEnvRaw}
              placeholder={'PORT=1610\nNODE_ENV=production'}
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              multiline
              textAlignVertical="top"
              testID="edit-stack-env"
            />
          </View>
          <Text style={styles.hint}>{t('stack_editEnvRawHint')}</Text>
        </View>

        <View style={styles.toggleRow}>
          <View style={styles.toggleLabelWrap}>
            <Icon name="restart" size={18} color={colors.accent} />
            <Text style={styles.toggleLabel}>{t('stack_editRedeploy')}</Text>
          </View>
          <Switch
            value={redeploy}
            onValueChange={setRedeploy}
            trackColor={{ false: colors.border, true: colors.accent }}
            thumbColor="#fff"
            testID="edit-stack-redeploy"
          />
        </View>

        {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}

        <Button
          label={busy ? t('connect_connecting') : t('stack_editSave')}
          icon="check"
          loading={busy}
          disabled={busy}
          onPress={() => void onSave()}
          style={{ marginTop: 16 }}
          testID="edit-stack-save"
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.bg },
    center: { alignItems: 'center', justifyContent: 'center' },
    muted: { color: colors.textDim },
    content: { padding: 16, paddingBottom: 180 },
    stackRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.md,
      backgroundColor: colors.surface,
    },
    stackName: { color: colors.text, fontSize: 15, fontWeight: '700', flex: 1 },
    field: { marginTop: 16 },
    label: { color: colors.text, fontSize: 13, fontWeight: '700', marginBottom: 4 },
    inputWrap: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.md,
      paddingHorizontal: 12,
    },
    input: {
      color: colors.text,
      paddingVertical: 12,
      fontSize: 13,
      fontFamily: 'monospace',
    },
    composeInput: { minHeight: 220 },
    envInput: { minHeight: 150 },
    hint: { color: colors.textDim, fontSize: 12, lineHeight: 18, marginTop: 6 },
    toggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 16,
      paddingVertical: 8,
    },
    toggleLabelWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    toggleLabel: { color: colors.text, fontSize: 15, fontWeight: '600' },
    reloadWrap: { paddingHorizontal: 16, marginTop: 12 },
  });
