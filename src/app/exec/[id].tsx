import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useDialog } from '../../components/Dialog';
import { Button, ErrorBanner } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { Text } from '../../components/Text';
import { useSettings } from '../../state/SettingsContext';
import type { ContainerExecResult } from '../../types';
import { radius } from '../../theme';
import type { Palette } from '../../theme/palettes';
import { useTheme, useThemedStyles } from '../../theme/styles';

export default function ContainerExecScreen() {
  const { client, t } = useSettings();
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const dialog = useDialog();
  const params = useLocalSearchParams<{ id?: string; name?: string }>();
  const containerId = Array.isArray(params.id) ? params.id[0] : params.id ?? '';
  const containerName = Array.isArray(params.name) ? params.name[0] : params.name ?? '';

  const [command, setCommand] = useState('');
  const [result, setResult] = useState<ContainerExecResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (!client) return;
    const cmd = command.trim();
    if (!cmd) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await client.runContainerCommand(containerId, ['sh', '-c', cmd]);
      setResult(res);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      dialog.alert({ title: t('exec_failed'), message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  const title = containerName ? `${t('exec_title')} · ${containerName}` : t('exec_title');

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 0}
    >
      <Stack.Screen options={{ title }} />
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        automaticallyAdjustKeyboardInsets
      >
        <Text style={styles.label}>{t('exec_command')}</Text>
        <View style={styles.inputWrap}>
          <Icon name="terminal" size={16} color={colors.textDim} style={styles.inputIcon} />
          <TextInput
            style={styles.input}
            value={command}
            onChangeText={setCommand}
            placeholder={t('exec_placeholder')}
            placeholderTextColor={colors.textDim}
            autoCapitalize="none"
            autoCorrect={false}
            multiline
            testID="exec-command"
          />
        </View>
        <Text style={styles.hint}>{t('exec_hint')}</Text>

        <Button
          label={busy ? t('exec_running') : t('exec_run')}
          icon="play"
          loading={busy}
          disabled={busy || !command.trim()}
          onPress={() => void run()}
          style={{ marginTop: 12 }}
          testID="exec-run"
        />

        {error ? <ErrorBanner message={error} /> : null}

        {result ? (
          <View style={styles.resultCard}>
            <View style={styles.resultHeader}>
              <Icon name="terminal" size={14} color={colors.accent} />
              <Text style={styles.resultTitle}>{t('exec_output')}</Text>
              <Text
                style={[
                  styles.exitCode,
                  { color: result.exitCode === 0 ? colors.green : colors.red },
                ]}
              >
                {t('exec_exitCode', { code: result.exitCode })}
              </Text>
            </View>
            {result.stdout ? (
              <Text style={styles.output} selectable>
                {result.stdout}
              </Text>
            ) : null}
            {result.stderr ? (
              <Text style={[styles.output, { color: colors.red }]} selectable>
                {result.stderr}
              </Text>
            ) : null}
            {!result.stdout && !result.stderr ? (
              <Text style={styles.noOutput}>{t('exec_noOutput')}</Text>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.bg },
    content: { padding: 16, paddingBottom: 180 },
    label: { color: colors.text, fontSize: 13, fontWeight: '700', marginBottom: 4 },
    inputWrap: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.md,
      paddingHorizontal: 12,
    },
    inputIcon: { marginTop: 13, marginRight: 8 },
    input: {
      flex: 1,
      color: colors.text,
      paddingVertical: 12,
      fontSize: 13,
      fontFamily: 'monospace',
    },
    hint: { color: colors.textDim, fontSize: 12, lineHeight: 18, marginTop: 6 },
    resultCard: {
      marginTop: 16,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.lg,
      backgroundColor: colors.surface,
      padding: 12,
      gap: 8,
    },
    resultHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    resultTitle: {
      color: colors.textDim,
      fontSize: 11,
      fontWeight: '800',
      textTransform: 'uppercase',
      flex: 1,
    },
    exitCode: { fontSize: 11, fontWeight: '700', fontFamily: 'monospace' },
    output: { color: colors.text, fontSize: 12, fontFamily: 'monospace', lineHeight: 17 },
    noOutput: { color: colors.textDim, fontSize: 12, fontStyle: 'italic' },
  });
