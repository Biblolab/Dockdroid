import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text as RNText, TextInput, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { XtermJsWebView, type XtermWebViewHandle } from '@fressh/react-native-xtermjs-webview';
import { Button } from '../../components/ui';
import { Text } from '../../components/Text';
import { useSettings } from '../../state/SettingsContext';
import { radius } from '../../theme';
import type { Palette } from '../../theme/palettes';
import { useTheme, useThemedStyles } from '../../theme/styles';
import { buildTerminalWsUrl, calculateTerminalSize } from '../../utils/terminal';

const TERMINAL_FONT_SIZE = 12;

type WsStatus = 'idle' | 'connecting' | 'connected' | 'closed' | 'error';

type RnWebSocketCtor = new (
  url: string,
  protocols?: string | string[] | null,
  options?: { headers?: Record<string, string> },
) => WebSocket;

export default function TerminalScreen() {
  const { client, t } = useSettings();
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const params = useLocalSearchParams<{ id?: string; name?: string }>();
  const containerId = Array.isArray(params.id) ? params.id[0] : params.id ?? '';
  const containerName = Array.isArray(params.name) ? params.name[0] : params.name ?? '';
  const termRef = useRef<XtermWebViewHandle | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const [initialized, setInitialized] = useState(false);
  const [status, setStatus] = useState<WsStatus>('idle');
  const [shells, setShells] = useState<string[]>(['/bin/sh']);
  const [shell, setShell] = useState('/bin/sh');
  const [userInput, setUserInput] = useState('');
  const [execUser, setExecUser] = useState('');
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [cellSize, setCellSize] = useState({ width: 0, height: 0 });

  const termSize = useMemo(
    () => calculateTerminalSize(viewport.width - 4, viewport.height - 4, cellSize.width, cellSize.height),
    [viewport, cellSize],
  );
  const sizeRef = useRef(termSize);

  useEffect(() => {
    sizeRef.current = termSize;
  }, [termSize]);

  useEffect(() => {
    if (!client || !containerId) return;
    let cancelled = false;
    void client.getContainerShells(containerId).then((res) => {
      if (cancelled) return;
      setShells(res.shells);
      setShell(res.defaultShell);
    });
    return () => {
      cancelled = true;
    };
  }, [client, containerId]);

  const connect = useCallback(() => {
    if (!client || !containerId || !initialized) return;
    const current = wsRef.current;
    if (current) {
      wsRef.current = null;
      current.onclose = null;
      current.onerror = null;
      current.onmessage = null;
      current.onopen = null;
      try {
        current.close();
      } catch {
        // ignore
      }
    }

    setStatus('connecting');
    try {
      const url = buildTerminalWsUrl(client.getBaseUrl(), containerId, {
        shell,
        user: execUser,
        envId: client.getEnvId(),
      });

      const headers = client.getAuthHeaders();
      const WebSocketCtor = WebSocket as unknown as RnWebSocketCtor;
      const ws = new WebSocketCtor(url, undefined, { headers });
      wsRef.current = ws;

      ws.onopen = () => {
        if (wsRef.current !== ws) return;
        setStatus('connected');
        ws.send(JSON.stringify({ type: 'resize', cols: sizeRef.current.cols, rows: sizeRef.current.rows }));
        termRef.current?.focus();
      };
      ws.onmessage = (event) => {
        if (wsRef.current !== ws) return;
        let msg: { type?: string; data?: string; message?: string };
        try {
          msg = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
        } catch {
          msg = { type: 'output', data: String(event.data ?? '') };
        }
        if (msg.type === 'output' && typeof msg.data === 'string') {
          termRef.current?.write(new TextEncoder().encode(msg.data));
        } else if (msg.type === 'error') {
          setStatus('error');
          const text = `\r\n\x1b[31m${msg.message || t('terminal_error')}\x1b[0m\r\n`;
          termRef.current?.write(new TextEncoder().encode(text));
        } else if (msg.type === 'exit') {
          setStatus('closed');
          termRef.current?.write(new TextEncoder().encode(`\r\n\x1b[90m${t('terminal_sessionEnded')}\x1b[0m\r\n`));
        }
      };
      ws.onerror = () => {
        if (wsRef.current !== ws) return;
        setStatus('error');
      };
      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        wsRef.current = null;
        setStatus((prev) => (prev === 'error' ? 'error' : 'closed'));
      };
    } catch {
      setStatus('error');
    }
  }, [client, containerId, execUser, initialized, shell, t]);

  useEffect(() => {
    if (!initialized) return;
    // Defer so connect()'s initial setStatus does not cascade renders from this effect.
    const timer = setTimeout(() => connect(), 0);
    return () => clearTimeout(timer);
  }, [initialized, shell, connect]);

  useEffect(() => {
    return () => {
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        ws.onclose = null;
        ws.onerror = null;
        ws.onmessage = null;
        ws.onopen = null;
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  useEffect(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'resize', cols: termSize.cols, rows: termSize.rows }));
    }
  }, [termSize]);

  function onData(data: string) {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'input', data }));
    }
  }

  function applyUser() {
    const next = userInput.trim();
    if (next !== execUser) {
      setExecUser(next);
    } else if (status !== 'connecting') {
      connect();
    }
  }

  const statusText =
    status === 'connecting'
      ? t('terminal_connecting')
      : status === 'connected'
        ? t('terminal_connected')
        : status === 'error'
          ? t('terminal_connectFailed')
          : status === 'closed'
            ? t('terminal_disconnected')
            : '';

  const canReconnect = status === 'error' || status === 'closed';

  return (
    <View style={styles.flex}>
      <Stack.Screen options={{ title: containerName ? `${t('terminal_title')} · ${containerName}` : t('terminal_title') }} />
      <View style={styles.toolbar}>
        {shells.length > 1 ? (
          <View style={styles.shellRow}>
            {shells.map((item) => (
              <Button
                key={item}
                label={item}
                small
                variant={item === shell ? 'primary' : 'secondary'}
                onPress={() => setShell(item)}
                disabled={status === 'connecting'}
              />
            ))}
          </View>
        ) : (
          <Text style={styles.shellLabel}>{shell}</Text>
        )}
        <View style={styles.userRow}>
          <Text style={styles.shellLabel}>{t('terminal_user')}</Text>
          <TextInput
            style={styles.userInput}
            value={userInput}
            onChangeText={setUserInput}
            placeholder={t('terminal_userPlaceholder')}
            placeholderTextColor={colors.textDim}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={applyUser}
            editable={status !== 'connecting'}
            testID="terminal-user"
          />
          <Button
            label={t('terminal_applyUser')}
            small
            variant="secondary"
            disabled={status === 'connecting'}
            onPress={applyUser}
            testID="terminal-apply-user"
          />
        </View>
        <View style={styles.statusRow}>
          <Text
            style={[
              styles.statusText,
              {
                color:
                  status === 'connected'
                    ? colors.green
                    : status === 'error'
                      ? colors.red
                      : colors.textDim,
              },
            ]}
          >
            {statusText}
          </Text>
          {canReconnect ? (
            <Button label={t('terminal_reconnect')} icon="refresh" small onPress={connect} />
          ) : null}
        </View>
      </View>

      <View
        style={styles.terminalWrap}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          setViewport((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
        }}
      >
        <RNText
          style={styles.measureText}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout;
            const cellWidth = width / 10;
            if (cellWidth > 0 && height > 0) {
              setCellSize((prev) =>
                prev.width === cellWidth && prev.height === height ? prev : { width: cellWidth, height },
              );
            }
          }}
        >
          MMMMMMMMMM
        </RNText>
        <XtermJsWebView
          ref={termRef}
          style={styles.terminal}
          size={termSize}
          autoFit={false}
          onInitialized={() => setInitialized(true)}
          onData={onData}
          xtermOptions={{
            fontFamily: 'monospace',
            fontSize: TERMINAL_FONT_SIZE,
            cursorBlink: true,
            theme: {
              background: colors.bg,
              foreground: colors.text,
              cursor: colors.accent,
            },
          }}
        />
      </View>
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.bg },
    toolbar: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      gap: 6,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      backgroundColor: colors.surface,
    },
    shellRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
    userRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    userInput: {
      flex: 1,
      minHeight: 30,
      paddingHorizontal: 8,
      paddingVertical: 4,
      color: colors.text,
      backgroundColor: colors.bg,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.sm,
      fontSize: 12,
      fontFamily: 'monospace',
    },
    measureText: {
      position: 'absolute',
      left: -1000,
      top: 0,
      opacity: 0,
      color: colors.text,
      fontFamily: 'monospace',
      fontSize: TERMINAL_FONT_SIZE,
      includeFontPadding: false,
    },
    shellLabel: { color: colors.textDim, fontSize: 11, fontFamily: 'monospace' },
    statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    statusText: { fontSize: 11, flex: 1 },
    terminalWrap: { flex: 1, minHeight: 0, padding: 2 },
    terminal: { flex: 1, backgroundColor: colors.bg },
  });
