import React, { useCallback, useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useDialog } from '../../components/Dialog';
import { Button, EmptyState, ErrorBanner, IconButton } from '../../components/ui';
import { Icon, type IconName } from '../../components/Icon';
import { Text } from '../../components/Text';
import { useSettings } from '../../state/SettingsContext';
import type { ContainerFileEntry } from '../../types';
import { formatBytes } from '../../utils/format';
import { radius } from '../../theme';
import type { Palette } from '../../theme/palettes';
import { useTheme, useThemedStyles } from '../../theme/styles';

function joinPath(dir: string, name: string): string {
  if (!dir || dir === '/') return `/${name}`;
  return `${dir.replace(/\/+$/, '')}/${name}`;
}

function parentPath(path: string): string {
  if (!path || path === '/') return '/';
  const trimmed = path.replace(/\/+$/, '');
  const idx = trimmed.lastIndexOf('/');
  return idx <= 0 ? '/' : trimmed.slice(0, idx);
}

function downloadDestination(name: string): File {
  return new File(Paths.cache, `${Date.now()}-${name}`);
}

function baseName(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  const idx = trimmed.lastIndexOf('/');
  return idx < 0 ? trimmed : trimmed.slice(idx + 1) || 'file';
}

export default function ContainerFilesScreen() {
  const { client, t } = useSettings();
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const dialog = useDialog();
  const params = useLocalSearchParams<{ id?: string; name?: string }>();
  const containerId = Array.isArray(params.id) ? params.id[0] : params.id ?? '';
  const containerName = Array.isArray(params.name) ? params.name[0] : params.name ?? '';

  const [path, setPath] = useState('/');
  const [entries, setEntries] = useState<ContainerFileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [filePath, setFilePath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState('');
  const [fileOriginal, setFileOriginal] = useState('');
  const [fileLoading, setFileLoading] = useState(false);
  const [fileSaving, setFileSaving] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  const load = useCallback(
    async (target: string, soft = false) => {
      if (!client || !containerId) return;
      if (soft) setRefreshing(true);
      else setLoading(true);
      try {
        const listing = await client.listContainerFiles(containerId, target);
        const sorted = [...listing.entries].sort((a, b) => {
          const ad = a.type === 'directory' ? 0 : 1;
          const bd = b.type === 'directory' ? 0 : 1;
          if (ad !== bd) return ad - bd;
          return a.name.localeCompare(b.name);
        });
        setEntries(sorted);
        setPath(listing.path || target);
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [client, containerId],
  );

  useEffect(() => {
    const timer = setTimeout(() => void load('/'), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function openFile(entry: ContainerFileEntry) {
    if (!client) return;
    const fullPath = joinPath(path, entry.name);
    setFilePath(fullPath);
    setFileLoading(true);
    setFileError(null);
    setFileContent('');
    setFileOriginal('');
    try {
      const content = await client.readContainerFile(containerId, fullPath);
      setFileContent(content);
      setFileOriginal(content);
    } catch (e) {
      setFileError(e instanceof Error ? e.message : String(e));
    } finally {
      setFileLoading(false);
    }
  }

  function closeFile() {
    setFilePath(null);
    setFileError(null);
    setFileContent('');
    setFileOriginal('');
  }

  async function saveFile() {
    if (!client || !filePath) return;
    setFileSaving(true);
    setFileError(null);
    try {
      await client.writeContainerFile(containerId, filePath, fileContent);
      setFileOriginal(fileContent);
      dialog.alert({
        title: t('files_saved'),
        message: t('files_savedMessage'),
        tone: 'success',
      });
    } catch (e) {
      setFileError(e instanceof Error ? e.message : String(e));
    } finally {
      setFileSaving(false);
    }
  }

  async function downloadFile(targetPath: string) {
    if (!client) return;
    setBusy(true);
    try {
      const url = client.buildUrl(`/api/containers/${encodeURIComponent(containerId)}/files/download`, {
        path: targetPath,
        format: 'tar.gz',
      });
      const name = `${baseName(targetPath).replace(/[^a-zA-Z0-9._-]+/g, '_') || 'files'}.tar.gz`;
      const dest = downloadDestination(name);
      const file = await File.downloadFileAsync(url, dest, {
        headers: client.getAuthHeaders(),
        idempotent: true,
      });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, { mimeType: 'application/gzip', UTI: 'org.gnu.gnu-zip-archive' });
      } else {
        dialog.alert({ title: t('files_download'), message: file.uri, tone: 'success' });
      }
    } catch (e) {
      dialog.alert({
        title: t('files_downloadFailedTitle'),
        message: e instanceof Error ? e.message : String(e),
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  }

  function confirmDelete(entry: ContainerFileEntry) {
    const fullPath = joinPath(path, entry.name);
    dialog.confirm({
      title: t('files_deleteTitle', { name: entry.name }),
      message: t('files_deleteMessage'),
      confirmLabel: t('files_delete'),
      destructive: true,
      onConfirm: () => {
        if (!client) return;
        setBusy(true);
        client
          .deleteContainerFile(containerId, fullPath)
          .then(() => {
            if (filePath === fullPath) closeFile();
            return load(path, true);
          })
          .catch((e) => {
            dialog.alert({
              title: t('actionFailed'),
              message: e instanceof Error ? e.message : String(e),
              tone: 'error',
            });
          })
          .finally(() => setBusy(false));
      },
    });
  }

  async function pickAndUpload() {
    if (!client) return;
    setBusy(true);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (picked.canceled) return;
      const assets = picked.assets ?? [];
      if (assets.length === 0) return;
      await client.uploadContainerFiles(
        containerId,
        path,
        assets.map((a) => ({ uri: a.uri, name: a.name, mimeType: a.mimeType })),
      );
      await load(path, true);
      dialog.alert({
        title: t('files_uploaded'),
        message: t('files_uploadedCount', { n: assets.length }),
        tone: 'success',
      });
    } catch (e) {
      dialog.alert({
        title: t('actionFailed'),
        message: e instanceof Error ? e.message : String(e),
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  }

  const title = containerName
    ? `${t('files_title')} · ${containerName}`
    : t('files_title');

  if (filePath) {
    const dirty = fileContent !== fileOriginal;
    return (
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 0}
      >
        <Stack.Screen options={{ title: t('files_editTitle') }} />
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.editorContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          automaticallyAdjustKeyboardInsets
        >
          <View style={styles.filePathRow}>
            <Icon name="file" size={14} color={colors.accent} />
            <Text style={styles.filePath} numberOfLines={2} selectable>
              {filePath}
            </Text>
          </View>

          {fileLoading ? (
            <Text style={styles.muted}>{t('files_loadingFile')}</Text>
          ) : (
            <TextInput
              style={styles.editorInput}
              value={fileContent}
              onChangeText={setFileContent}
              placeholder={t('files_emptyFile')}
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              multiline
              textAlignVertical="top"
              editable={!fileSaving}
              testID="file-content"
            />
          )}

          {fileError ? <ErrorBanner message={fileError} /> : null}

          <View style={styles.editorActions}>
            <Button
              label={t('files_save')}
              icon="check"
              loading={fileSaving}
              disabled={fileSaving || fileLoading || !dirty}
              onPress={() => void saveFile()}
              testID="file-save"
            />
            <Button
              label={t('files_download')}
              icon="download"
              variant="secondary"
              disabled={busy}
              onPress={() => void downloadFile(filePath)}
            />
            <Button
              label={t('files_delete')}
              icon="trash"
              variant="danger"
              disabled={busy}
              onPress={() =>
                confirmDelete({
                  name: baseName(filePath),
                  type: 'file',
                  size: 0,
                })
              }
            />
            <Button
              label={t('common_close')}
              icon="arrowLeft"
              variant="secondary"
              onPress={closeFile}
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  const iconFor = (entry: ContainerFileEntry): IconName =>
    entry.type === 'directory' ? 'folder' : entry.type === 'symlink' ? 'link' : 'file';

  return (
    <View style={styles.flex}>
      <Stack.Screen options={{ title }} />
      <View style={styles.toolbar}>
        <IconButton
          icon="arrowLeft"
          accessibilityLabel={t('files_up')}
          onPress={() => void load(parentPath(path))}
          disabled={path === '/' || busy}
        />
        <Text style={styles.path} numberOfLines={1} selectable>
          {path}
        </Text>
        <IconButton
          icon="refresh"
          accessibilityLabel={t('common_retry')}
          onPress={() => void load(path, true)}
          disabled={busy}
        />
        <IconButton
          icon="upload"
          accessibilityLabel={t('files_upload')}
          onPress={() => void pickAndUpload()}
          variant="primary"
          disabled={busy}
          testID="files-upload"
        />
      </View>

      {error ? <ErrorBanner message={error} onRetry={() => void load(path)} /> : null}

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
      >
        {loading ? (
          <Text style={styles.muted}>{t('files_loading')}</Text>
        ) : entries.length === 0 ? (
          <EmptyState title={t('files_empty')} icon="folder" />
        ) : (
          entries.map((entry) => (
            <Pressable
              key={entry.name}
              onPress={() => {
                if (entry.type === 'directory') void load(joinPath(path, entry.name));
                else void openFile(entry);
              }}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
              testID={`file-${entry.name}`}
            >
              <Icon
                name={iconFor(entry)}
                size={17}
                color={entry.type === 'directory' ? colors.accent : colors.textDim}
              />
              <View style={styles.rowInfo}>
                <Text style={styles.rowName} numberOfLines={1}>
                  {entry.name}
                </Text>
                {entry.type !== 'directory' ? (
                  <Text style={styles.rowMeta}>
                    {formatBytes(entry.size)}
                    {entry.modified ? ` · ${entry.modified}` : ''}
                  </Text>
                ) : null}
              </View>
              <IconButton
                icon="download"
                accessibilityLabel={t('files_download')}
                onPress={() => void downloadFile(joinPath(path, entry.name))}
                disabled={busy}
              />
              <IconButton
                icon="trash"
                accessibilityLabel={t('files_delete')}
                onPress={() => confirmDelete(entry)}
                variant="ghost"
                disabled={busy}
              />
            </Pressable>
          ))
        )}
        {refreshing ? <Text style={styles.muted}>{t('files_loading')}</Text> : null}
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.bg },
    toolbar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      backgroundColor: colors.surface,
    },
    path: {
      flex: 1,
      color: colors.text,
      fontSize: 12,
      fontFamily: 'monospace',
    },
    content: { padding: 12, gap: 6, paddingBottom: 40 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      borderRadius: radius.md,
    },
    rowPressed: { borderColor: colors.accent },
    rowInfo: { flex: 1, gap: 2 },
    rowName: { color: colors.text, fontSize: 14, fontWeight: '600' },
    rowMeta: { color: colors.textDim, fontSize: 11, fontFamily: 'monospace' },
    muted: { color: colors.textDim, padding: 16 },
    editorContent: { padding: 16, paddingBottom: 180, gap: 12 },
    filePathRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 10,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.md,
      backgroundColor: colors.surface,
    },
    filePath: { color: colors.text, fontSize: 12, fontFamily: 'monospace', flex: 1 },
    editorInput: {
      minHeight: 280,
      color: colors.text,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.md,
      padding: 12,
      fontSize: 13,
      fontFamily: 'monospace',
      textAlignVertical: 'top',
    },
    editorActions: { gap: 8, marginTop: 8 },
  });
