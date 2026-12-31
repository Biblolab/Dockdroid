import React, { useCallback, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Button, EmptyState, ErrorBanner } from '../../components/ui';
import { useDialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { Text } from '../../components/Text';
import { useSettings } from '../../state/SettingsContext';
import type {
  BackupConfig,
  BackupDestination,
  GitStack,
  Schedule,
} from '../../types';
import { alpha, radius } from '../../theme';
import type { Palette } from '../../theme/palettes';
import { useTheme, useThemedStyles } from '../../theme/styles';

type TabKey = 'git' | 'schedules' | 'backups';

export default function AutomationsScreen() {
  const { client, t, lang } = useSettings();
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const dialog = useDialog();
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>('git');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [gitStacks, setGitStacks] = useState<GitStack[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [backupConfigs, setBackupConfigs] = useState<BackupConfig[]>([]);
  const [backupDestinations, setBackupDestinations] = useState<BackupDestination[]>([]);

  const load = useCallback(
    async (which: TabKey = tab, soft = false) => {
      if (!client) return;
      if (soft) setRefreshing(true);
      else setLoading(true);
      try {
        if (which === 'git') {
          setGitStacks(await client.getGitStacks());
        } else if (which === 'schedules') {
          setSchedules(await client.getSchedules());
        } else {
          const [configs, destinations] = await Promise.all([
            client.getBackupConfigs(),
            client.getBackupDestinations().catch(() => []),
          ]);
          setBackupConfigs(configs);
          setBackupDestinations(destinations);
        }
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [client, tab],
  );

  useFocusEffect(
    useCallback(() => {
      void load(tab);
    }, [load, tab]),
  );

  const locale = lang === 'nb' ? 'nb-NO' : lang === 'es' ? 'es-ES' : lang === 'fr' ? 'fr-FR' : 'en-GB';
  const formatTime = (value: string | null): string => {
    if (!value) return t('automate_never');
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return value;
    try {
      return d.toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    } catch {
      return value;
    }
  };

  async function handleGitSync(stack: GitStack) {
    if (!client) return;
    setBusyKey(`git:${stack.id}`);
    try {
      const result = await client.syncGitStack(stack.id);
      if (!result.success) throw new Error(result.error || t('automate_runFailed'));
      await load('git', true);
      dialog.alert({ title: t('automate_syncOk'), message: stack.stackName, tone: 'success' });
    } catch (e) {
      dialog.alert({ title: t('actionFailed'), message: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally {
      setBusyKey(null);
    }
  }

  function handleGitDeploy(stack: GitStack) {
    if (!client) return;
    dialog.confirm({
      title: t('automate_deploy'),
      message: stack.stackName,
      confirmLabel: t('automate_deploy'),
      onConfirm: () => {
        setBusyKey(`git:${stack.id}`);
        client
          .deployGitStack(stack.id)
          .then(async (result) => {
            if (!result.success) throw new Error(result.error || t('automate_runFailed'));
            await load('git', true);
            dialog.alert({ title: t('automate_deployOk'), message: stack.stackName, tone: 'success' });
          })
          .catch((e) => {
            dialog.alert({ title: t('actionFailed'), message: e instanceof Error ? e.message : String(e), tone: 'error' });
          })
          .finally(() => setBusyKey(null));
      },
    });
  }

  async function handleToggleSchedule(schedule: Schedule) {
    if (!client) return;
    setBusyKey(`schedule:${schedule.id}`);
    try {
      await client.toggleSchedule(schedule.type, schedule.id);
      await load('schedules', true);
    } catch (e) {
      dialog.alert({ title: t('actionFailed'), message: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRunSchedule(schedule: Schedule) {
    if (!client) return;
    setBusyKey(`schedule:${schedule.id}`);
    try {
      const message = await client.runSchedule(schedule.type, schedule.id);
      dialog.alert({ title: t('automate_runOk'), message: message || schedule.name, tone: 'success' });
      await load('schedules', true);
    } catch (e) {
      dialog.alert({ title: t('actionFailed'), message: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRunBackup(config: BackupConfig) {
    if (!client) return;
    setBusyKey(`backup:${config.id}`);
    try {
      const result = await client.runBackupConfig(config.id);
      dialog.alert({
        title: t('automate_backupRun'),
        message: result.status ? `${config.targetName}: ${result.status}` : config.targetName,
        tone: 'success',
      });
      await load('backups', true);
    } catch (e) {
      dialog.alert({ title: t('actionFailed'), message: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleStopBackup(config: BackupConfig) {
    if (!client) return;
    setBusyKey(`backup:${config.id}`);
    try {
      const stopped = await client.stopBackupConfig(config.id);
      dialog.alert({
        title: t('automate_backupStop'),
        message: stopped ? t('automate_backupStopRequested') : t('automate_never'),
        tone: 'default',
      });
      await load('backups', true);
    } catch (e) {
      dialog.alert({ title: t('actionFailed'), message: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally {
      setBusyKey(null);
    }
  }

  const destinationName = (id: number): string =>
    backupDestinations.find((d) => d.id === id)?.name ?? `#${id}`;

  const tabs: { key: TabKey; label: string; icon: 'github' | 'clock' | 'database' }[] = [
    { key: 'git', label: t('automate_git'), icon: 'github' },
    { key: 'schedules', label: t('automate_schedules'), icon: 'clock' },
    { key: 'backups', label: t('automate_backups'), icon: 'database' },
  ];

  return (
    <View style={styles.flex}>
      <View style={styles.segmentRow}>
        {tabs.map((item) => (
          <Button
            key={item.key}
            label={item.label}
            icon={item.icon}
            small
            variant={tab === item.key ? 'primary' : 'secondary'}
            onPress={() => setTab(item.key)}
            style={styles.segmentButton}
            testID={`automate-${item.key}`}
          />
        ))}
      </View>

      {error ? <ErrorBanner message={error} onRetry={() => void load(tab)} /> : null}

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load(tab, true)}
            tintColor={colors.accent}
          />
        }
      >
        {loading ? <Text style={styles.muted}>{t('automate_loading')}</Text> : null}

        {!loading && tab === 'git'
          ? gitStacks.length === 0
            ? <EmptyState title={t('automate_emptyGit')} icon="github" />
            : gitStacks.map((stack) => {
                const busy = busyKey === `git:${stack.id}`;
                return (
                  <View key={stack.id} style={styles.card}>
                    <View style={styles.cardHeader}>
                      <Icon name="github" size={16} color={colors.accent} />
                      <Text style={styles.cardTitle}>{stack.stackName}</Text>
                      {stack.syncStatus ? (
                        <View style={styles.badge}>
                          <Text style={styles.badgeText}>{stack.syncStatus}</Text>
                        </View>
                      ) : null}
                    </View>
                    {stack.repository ? (
                      <Text style={styles.metaText} numberOfLines={1}>
                        {t('automate_repository')}: {stack.repository.name} · {stack.repository.url}
                      </Text>
                    ) : null}
                    <Text style={styles.metaText}>
                      {t('automate_branch')}: {stack.branch || stack.repository?.branch || '—'}
                    </Text>
                    <Text style={styles.metaText}>
                      {t('automate_lastSync', { time: formatTime(stack.lastSync) })}
                    </Text>
                    {stack.lastCommit ? (
                      <Text style={styles.monoText} numberOfLines={1}>
                        {stack.lastCommit.slice(0, 12)}
                      </Text>
                    ) : null}
                    {stack.syncError ? <Text style={styles.errorText}>{stack.syncError}</Text> : null}
                    <View style={styles.cardActions}>
                      <Button
                        label={t('automate_sync')}
                        icon="sync"
                        variant="secondary"
                        small
                        loading={busy}
                        disabled={busy}
                        onPress={() => void handleGitSync(stack)}
                        testID={`git-sync-${stack.id}`}
                      />
                      <Button
                        label={t('automate_deploy')}
                        icon="play"
                        small
                        loading={busy}
                        disabled={busy}
                        onPress={() => handleGitDeploy(stack)}
                        testID={`git-deploy-${stack.id}`}
                      />
                    </View>
                  </View>
                );
              })
          : null}

        {!loading && tab === 'schedules'
          ? schedules.length === 0
            ? <EmptyState title={t('automate_emptySchedules')} icon="clock" />
            : schedules.map((schedule) => {
                const busy = busyKey === `schedule:${schedule.id}`;
                return (
                  <View key={`${schedule.type}:${schedule.id}`} style={styles.card}>
                    <View style={styles.cardHeader}>
                      <Icon name="clock" size={16} color={colors.accent} />
                      <Text style={styles.cardTitle}>{schedule.name}</Text>
                      {!schedule.isSystem ? (
                        <Switch
                          value={schedule.enabled}
                          onValueChange={() => void handleToggleSchedule(schedule)}
                          disabled={busy}
                          trackColor={{ false: colors.border, true: colors.accent }}
                          thumbColor="#fff"
                        />
                      ) : null}
                    </View>
                    {schedule.description ? (
                      <Text style={styles.metaText}>{schedule.description}</Text>
                    ) : null}
                    <View style={styles.tagRow}>
                      <View style={styles.badge}>
                        <Text style={styles.badgeText}>{schedule.type}</Text>
                      </View>
                      <Text style={styles.monoText}>{schedule.cronExpression || '—'}</Text>
                    </View>
                    <Text style={styles.metaText}>
                      {t('automate_nextRun', { time: formatTime(schedule.nextRun) })}
                    </Text>
                    <View style={styles.cardActions}>
                      <Button
                        label={t('automate_run')}
                        icon="play"
                        variant="secondary"
                        small
                        loading={busy}
                        disabled={busy}
                        onPress={() => void handleRunSchedule(schedule)}
                        testID={`schedule-run-${schedule.type}-${schedule.id}`}
                      />
                    </View>
                  </View>
                );
              })
          : null}

        {!loading && tab === 'backups' ? (
          <Button
            label={t('automate_backupAdd')}
            icon="plus"
            small
            variant="secondary"
            onPress={() => router.push('/backup-edit')}
            style={{ alignSelf: 'flex-start' }}
            testID="backup-add"
          />
        ) : null}

        {!loading && tab === 'backups'
          ? backupConfigs.length === 0
            ? <EmptyState title={t('automate_emptyBackups')} icon="database" />
            : backupConfigs.map((config) => {
                const busy = busyKey === `backup:${config.id}`;
                return (
                  <View key={config.id} style={styles.card}>
                    <View style={styles.cardHeader}>
                      <Icon name="database" size={16} color={colors.accent} />
                      <Text style={styles.cardTitle}>{config.targetName}</Text>
                      <View style={styles.badge}>
                        <Text style={styles.badgeText}>{config.type}</Text>
                      </View>
                    </View>
                    <Text style={styles.metaText}>
                      {t('automate_destination')}: {destinationName(config.destinationId)}
                    </Text>
                    <Text style={styles.monoText}>{config.schedule || t('automate_noSchedule')}</Text>
                    {config.lastBackupStatus ? (
                      <Text
                        style={[
                          styles.metaText,
                          { color: config.lastBackupStatus === 'success' ? colors.green : colors.amber },
                        ]}
                      >
                        {t('automate_lastBackup', {
                          status: `${config.lastBackupStatus}${config.lastBackupAt ? ` · ${formatTime(config.lastBackupAt)}` : ''}`,
                        })}
                      </Text>
                    ) : null}
                    <View style={styles.cardActions}>
                      <Button
                        label={t('automate_backupRun')}
                        icon="play"
                        small
                        loading={busy}
                        disabled={busy}
                        onPress={() => void handleRunBackup(config)}
                        testID={`backup-run-${config.id}`}
                      />
                      <Button
                        label={t('automate_backupStop')}
                        icon="stop"
                        variant="secondary"
                        small
                        disabled={busy}
                        onPress={() => void handleStopBackup(config)}
                        testID={`backup-stop-${config.id}`}
                      />
                      <Button
                        label={t('automate_backupEdit')}
                        icon="pencil"
                        variant="secondary"
                        small
                        disabled={busy}
                        onPress={() => router.push({ pathname: '/backup-edit', params: { id: String(config.id) } })}
                        testID={`backup-edit-${config.id}`}
                      />
                    </View>
                  </View>
                );
              })
          : null}
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.bg },
    segmentRow: {
      flexDirection: 'row',
      gap: 6,
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 4,
    },
    segmentButton: { flex: 1 },
    content: { padding: 16, paddingBottom: 40, gap: 10 },
    muted: { color: colors.textDim, fontSize: 13 },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.lg,
      padding: 14,
      gap: 6,
    },
    cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    cardTitle: { color: colors.text, fontSize: 15, fontWeight: '700', flex: 1 },
    metaText: { color: colors.textDim, fontSize: 12, lineHeight: 17 },
    monoText: { color: colors.text, fontSize: 12, fontFamily: 'monospace' },
    errorText: { color: colors.red, fontSize: 12, lineHeight: 17 },
    badge: {
      borderWidth: 1,
      borderColor: alpha(colors.accent, 0.5),
      backgroundColor: alpha(colors.accent, 0.1),
      borderRadius: radius.sm,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    badgeText: { color: colors.accent, fontSize: 10, fontWeight: '700' },
    tagRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    cardActions: { flexDirection: 'row', gap: 8, marginTop: 6, flexWrap: 'wrap' },
  });
