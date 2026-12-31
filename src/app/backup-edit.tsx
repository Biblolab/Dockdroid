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
import { Button, ErrorBanner } from '../components/ui';
import { useDialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { Text } from '../components/Text';
import { useSettings } from '../state/SettingsContext';
import type { BackupConfigInput, BackupDestination } from '../types';
import { radius } from '../theme';
import type { Palette } from '../theme/palettes';
import { useTheme, useThemedStyles } from '../theme/styles';

export default function BackupEditScreen() {
  const { client, settings, t } = useSettings();
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const dialog = useDialog();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const rawId = Array.isArray(params.id) ? params.id[0] : params.id;
  const configId = rawId ? Number(rawId) : null;
  const editing = configId !== null && Number.isFinite(configId) && configId > 0;

  const [destinations, setDestinations] = useState<BackupDestination[]>([]);
  const [containers, setContainers] = useState<string[]>([]);
  const [stacks, setStacks] = useState<string[]>([]);
  const [targetType, setTargetType] = useState<'container' | 'stack'>('container');
  const [targetName, setTargetName] = useState('');
  const [destinationId, setDestinationId] = useState<number | null>(null);
  const [schedule, setSchedule] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [allVolumes, setAllVolumes] = useState(true);
  const [stopBefore, setStopBefore] = useState(false);
  const [existingSelectedVolumes, setExistingSelectedVolumes] = useState<string[] | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    setError(null);
    try {
      const [dest, conts, stks] = await Promise.all([
        client.getBackupDestinations(),
        client.getContainers().catch(() => []),
        client.getStacks().catch(() => []),
      ]);
      setDestinations(dest);
      const cNames = [...new Set(conts.map((c) => c.name))].sort((a, b) => a.localeCompare(b));
      const sNames = [...new Set(stks.map((s) => s.name))].sort((a, b) => a.localeCompare(b));
      setContainers(cNames);
      setStacks(sNames);
      if (editing && configId) {
        const config = await client.getBackupConfig(configId);
        setTargetType(config.type === 'stack' ? 'stack' : 'container');
        setTargetName(config.targetName);
        setDestinationId(config.destinationId);
        setSchedule(config.schedule ?? '');
        setEnabled(config.enabled);
        setAllVolumes(config.allVolumes !== false);
        setStopBefore(config.stopBeforeBackup === true);
        setExistingSelectedVolumes(config.selectedVolumes);
      } else {
        setDestinationId((prev) => prev ?? dest[0]?.id ?? null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [client, configId, editing]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function onSave() {
    if (!client || !destinationId || !targetName.trim()) {
      setError(t('backup_required'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (editing && configId) {
        await client.updateBackupConfig(configId, {
          destinationId,
          enabled,
          allVolumes,
          selectedVolumes: allVolumes ? undefined : (existingSelectedVolumes ?? []),
          stopBeforeBackup: stopBefore,
          schedule: schedule.trim() || null,
        });
      } else {
        const envNum = settings?.envId ? Number(settings.envId) : NaN;
        const body: BackupConfigInput = {
          destinationId,
          type: targetType,
          targetName: targetName.trim(),
          ...(Number.isFinite(envNum) ? { environmentId: envNum } : {}),
          enabled,
          allVolumes,
          selectedVolumes: allVolumes ? undefined : [],
          stopBeforeBackup: stopBefore,
          schedule: schedule.trim() || null,
        };
        await client.createBackupConfig(body);
      }
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('automate_backupFailed'));
    } finally {
      setBusy(false);
    }
  }

  function onDelete() {
    if (!client || !configId) return;
    dialog.confirm({
      title: t('backup_deleteTitle'),
      message: t('backup_deleteMessage', { name: targetName || `#${configId}` }),
      confirmLabel: t('backup_deleteConfirm'),
      destructive: true,
      onConfirm: () => {
        setBusy(true);
        client
          .deleteBackupConfig(configId)
          .then(() => router.back())
          .catch((e) => {
            setBusy(false);
            setError(e instanceof Error ? e.message : t('automate_backupFailed'));
          });
      },
    });
  }

  const targetChoices = targetType === 'stack' ? stacks : containers;

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 0}
    >
      <Stack.Screen options={{ title: editing ? t('automate_backupEditTitle') : t('automate_backupAdd') }} />
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        automaticallyAdjustKeyboardInsets
      >
        {loading ? <Text style={styles.muted}>{t('list_loading')}</Text> : null}

        {!editing && !loading ? (
          <>
            <Text style={styles.label}>{t('backup_targetType')}</Text>
            <View style={styles.row}>
              <Button
                label={t('backup_targetContainer')}
                small
                variant={targetType === 'container' ? 'primary' : 'secondary'}
                onPress={() => {
                  setTargetType('container');
                  setTargetName('');
                }}
                style={styles.flex1}
              />
              <Button
                label={t('backup_targetStack')}
                small
                variant={targetType === 'stack' ? 'primary' : 'secondary'}
                onPress={() => {
                  setTargetType('stack');
                  setTargetName('');
                }}
                style={styles.flex1}
              />
            </View>
          </>
        ) : null}

        <Text style={styles.label}>{t('backup_target')}</Text>
        {editing ? (
          <View style={styles.readonlyBox}>
            <Icon name={targetType === 'stack' ? 'layers' : 'cube'} size={15} color={colors.accent} />
            <Text style={styles.readonlyText}>
              {targetName} · {targetType}
            </Text>
          </View>
        ) : targetChoices.length === 0 && !loading ? (
          <Text style={styles.hint}>{t('backup_noTargets')}</Text>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {targetChoices.map((name) => (
              <Button
                key={name}
                label={name}
                small
                variant={targetName === name ? 'primary' : 'secondary'}
                onPress={() => setTargetName(name)}
                testID={`backup-target-${name}`}
              />
            ))}
          </ScrollView>
        )}

        <Text style={styles.label}>{t('backup_destination')}</Text>
        {!loading && destinations.length === 0 ? (
          <Text style={styles.hint}>{t('backup_noDestinations')}</Text>
        ) : (
          <View style={styles.chips}>
            {destinations.map((d) => (
              <Button
                key={d.id}
                label={d.name || `#${d.id}`}
                small
                variant={destinationId === d.id ? 'primary' : 'secondary'}
                onPress={() => setDestinationId(d.id)}
                testID={`backup-destination-${d.id}`}
              />
            ))}
          </View>
        )}

        <Text style={styles.label}>{t('backup_schedule')}</Text>
        <View style={styles.inputWrap}>
          <Icon name="clock" size={16} color={colors.textDim} style={styles.inputIcon} />
          <TextInput
            style={styles.input}
            value={schedule}
            onChangeText={setSchedule}
            placeholder="0 3 * * *"
            placeholderTextColor={colors.textDim}
            autoCapitalize="none"
            autoCorrect={false}
            testID="backup-schedule"
          />
        </View>
        <Text style={styles.hint}>{t('backup_scheduleHint')}</Text>

        <View style={styles.toggleRow}>
          <Text style={styles.toggleLabel}>{t('backup_enabled')}</Text>
          <Switch
            value={enabled}
            onValueChange={setEnabled}
            trackColor={{ false: colors.border, true: colors.accent }}
            thumbColor="#fff"
          />
        </View>
        <View style={styles.toggleRow}>
          <Text style={styles.toggleLabel}>{t('backup_allVolumes')}</Text>
          <Switch
            value={allVolumes}
            onValueChange={setAllVolumes}
            trackColor={{ false: colors.border, true: colors.accent }}
            thumbColor="#fff"
          />
        </View>
        {!allVolumes ? <Text style={styles.hint}>{t('backup_selectedVolumesNote')}</Text> : null}
        <View style={styles.toggleRow}>
          <Text style={styles.toggleLabel}>{t('backup_stopBefore')}</Text>
          <Switch
            value={stopBefore}
            onValueChange={setStopBefore}
            trackColor={{ false: colors.border, true: colors.accent }}
            thumbColor="#fff"
          />
        </View>

        {error ? <ErrorBanner message={error} /> : null}

        <Button
          label={busy ? t('connect_connecting') : t('backup_save')}
          icon="check"
          loading={busy}
          disabled={busy || loading}
          onPress={() => void onSave()}
          style={{ marginTop: 18 }}
          testID="backup-save"
        />
        {editing ? (
          <Button
            label={t('backup_deleteConfirm')}
            icon="trash"
            variant="danger"
            disabled={busy}
            onPress={onDelete}
            style={{ marginTop: 10 }}
            testID="backup-delete"
          />
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.bg },
    content: { padding: 16, paddingBottom: 80 },
    muted: { color: colors.textDim },
    label: { color: colors.text, fontSize: 13, fontWeight: '700', marginTop: 14, marginBottom: 5 },
    row: { flexDirection: 'row', gap: 8 },
    flex1: { flex: 1 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    hint: { color: colors.textDim, fontSize: 12, lineHeight: 17, marginTop: 5 },
    readonlyBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.md,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    readonlyText: { color: colors.text, fontSize: 14, fontWeight: '600' },
    inputWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.md,
      paddingHorizontal: 12,
    },
    inputIcon: { marginRight: 8 },
    input: { flex: 1, color: colors.text, paddingVertical: 11, fontSize: 14 },
    toggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 12,
      paddingVertical: 4,
    },
    toggleLabel: { color: colors.text, fontSize: 14, fontWeight: '600', flex: 1, paddingRight: 12 },
  });
