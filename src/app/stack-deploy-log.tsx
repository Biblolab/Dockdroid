import React, { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { EmptyState, ErrorBanner } from '../components/ui';
import { Text } from '../components/Text';
import { useSettings } from '../state/SettingsContext';
import { radius } from '../theme';
import type { Palette } from '../theme/palettes';
import { useThemedStyles } from '../theme/styles';

export default function StackDeployLogScreen() {
  const { client, t } = useSettings();
  const styles = useThemedStyles(makeStyles);
  const params = useLocalSearchParams<{ name?: string | string[]; runId?: string | string[] }>();
  const stackName = Array.isArray(params.name) ? params.name[0] : params.name ?? '';
  const runId = Number(Array.isArray(params.runId) ? params.runId[0] : params.runId);
  const [log, setLog] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client || !stackName || !Number.isFinite(runId)) return;
    setLoading(true);
    try {
      setLog(await client.getStackDeployLog(stackName, runId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('stack_deploy_logFailed'));
    } finally {
      setLoading(false);
    }
  }, [client, runId, stackName, t]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return (
    <View style={styles.flex}>
      <Stack.Screen options={{ title: t('stack_deploy_logTitle') }} />
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading ? (
        <Text style={styles.muted}>{t('list_loading')}</Text>
      ) : log ? (
        <ScrollView style={styles.box} contentContainerStyle={styles.content}>
          <Text style={styles.log} selectable>
            {log}
          </Text>
        </ScrollView>
      ) : (
        <EmptyState title={t('stack_deploy_logEmpty')} icon="file" />
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.bg },
    muted: { color: colors.textDim, padding: 16 },
    box: {
      flex: 1,
      margin: 12,
      backgroundColor: colors.bgDeep,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.md,
    },
    content: { padding: 12 },
    log: { color: colors.text, fontFamily: 'monospace', fontSize: 11, lineHeight: 16 },
  });
