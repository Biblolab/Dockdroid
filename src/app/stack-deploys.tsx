import React, { useCallback, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Button, EmptyState, ErrorBanner } from '../components/ui';
import { Text } from '../components/Text';
import { useSettings } from '../state/SettingsContext';
import type { StackDeployRun } from '../types';
import { radius } from '../theme';
import type { Palette } from '../theme/palettes';
import { useTheme, useThemedStyles } from '../theme/styles';

export default function StackDeploysScreen() {
  const { client, t, lang } = useSettings();
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const params = useLocalSearchParams<{ name?: string | string[] }>();
  const stackName = Array.isArray(params.name) ? params.name[0] : params.name ?? '';
  const [runs, setRuns] = useState<StackDeployRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const locale = lang === 'nb' ? 'nb-NO' : lang === 'es' ? 'es-ES' : lang === 'fr' ? 'fr-FR' : 'en-GB';
  const formatTime = (value: string | null): string => {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return value;
    try {
      return d.toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    } catch {
      return value;
    }
  };

  const load = useCallback(
    async (soft = false) => {
      if (!client || !stackName) return;
      if (soft) setRefreshing(true);
      else setLoading(true);
      try {
        setRuns(await client.getStackDeploys(stackName));
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [client, stackName],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const statusColor = (status: string): string => {
    const s = status.toLowerCase();
    if (s === 'success' || s === 'completed') return colors.green;
    if (s === 'failed' || s === 'error') return colors.red;
    return colors.amber;
  };

  return (
    <View style={styles.flex}>
      <Stack.Screen options={{ title: t('stack_deploys_title') }} />
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && runs.length === 0 ? (
        <Text style={styles.muted}>{t('list_loading')}</Text>
      ) : (
        <FlatList
          data={runs}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={colors.accent} />
          }
          ListHeaderComponent={<Text style={styles.stackName}>{stackName}</Text>}
          ListEmptyComponent={<EmptyState title={t('stack_deploys_empty')} icon="clock" />}
          renderItem={({ item }) => (
            <View style={styles.card}>
              <View style={styles.header}>
                <Text style={styles.title}>#{item.id}</Text>
                <View style={[styles.pill, { borderColor: statusColor(item.status) }]}>
                  <Text style={[styles.pillText, { color: statusColor(item.status) }]}>{item.status}</Text>
                </View>
              </View>
              <Text style={styles.meta}>{t('stack_deploy_triggeredBy', { by: item.triggeredBy })}</Text>
              <Text style={styles.meta}>{formatTime(item.triggeredAt)}</Text>
              {item.duration !== null ? (
                <Text style={styles.meta}>{t('stack_deploy_duration', { seconds: item.duration })}</Text>
              ) : null}
              {item.errorMessage ? <Text style={styles.error}>{item.errorMessage}</Text> : null}
              <View style={styles.actions}>
                <Button
                  label={t('stack_deploy_log')}
                  icon="file"
                  small
                  variant="secondary"
                  onPress={() =>
                    router.push({
                      pathname: '/stack-deploy-log',
                      params: { name: stackName, runId: String(item.id) },
                    })
                  }
                  testID={`deploy-log-${item.id}`}
                />
              </View>
            </View>
          )}
        />
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.bg },
    muted: { color: colors.textDim, padding: 16 },
    list: { padding: 16, gap: 10, paddingBottom: 40 },
    stackName: { color: colors.text, fontSize: 16, fontWeight: '800', marginBottom: 4 },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.lg,
      padding: 12,
      gap: 4,
    },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    title: { color: colors.text, fontSize: 14, fontWeight: '800', fontFamily: 'monospace' },
    pill: { borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: 7, paddingVertical: 2 },
    pillText: { fontSize: 10, fontWeight: '700' },
    meta: { color: colors.textDim, fontSize: 12 },
    error: { color: colors.red, fontSize: 12, lineHeight: 17 },
    actions: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 6 },
  });
