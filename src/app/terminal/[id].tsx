import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { XtermJsWebView, type XtermWebViewHandle } from '@fressh/react-native-xtermjs-webview';
import { Button } from '../../components/ui';
import { Text } from '../../components/Text';
import { useSettings } from '../../state/SettingsContext';
import type { Palette } from '../../theme/palettes';
import { useTheme, useThemedStyles } from '../../theme/styles';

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
  const { width, height } = useWindowDimensions();

  const termRef = useRef<XtermWebViewHandle | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const [initialized, setInitialized] = useState(false);
  const [status, setStatus] = useState<WsStatus>('idle');
  const [shells, setShells] = useState<string[]>(['/bin/sh']);
  const [shell, setShell] = useState('/bin/sh');

  const termSize = useMemo(
    () => ({
      cols: Math.max(24, Math.floor((width - 8) / 7.9)),
      rows: Math.max(10, Math.floor((height - 190) / 17)),
    }),
    [width, height],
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
      const wsBase = client.getBaseUrl().replace(/^http/i, 'ws');
      let url = `${wsBase}/api/containers/${encodeURIComponent(containerId)}/exec?shell=${encodeURIComponent(shell)}&user=root`;
      const envId = client.getEnvId();
      if (envId) url += `&envId=${encodeURIComponent(envId)}`;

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
  }, [client, containerId, initialized, shell, t]);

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

      <View style={styles.terminalWrap}>
        <XtermJsWebView
          ref={termRef}
          style={styles.terminal}
          size={termSize}
          autoFit={false}
          onInitialized={() => setInitialized(true)}
          onData={onData}
          xtermOptions={{
            fontFamily: 'monospace',
            fontSize: 12,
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
    shellLabel: { color: colors.textDim, fontSize: 11, fontFamily: 'monospace' },
    statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    statusText: { fontSize: 11, flex: 1 },
    terminalWrap: { flex: 1, minHeight: 0, padding: 2 },
    terminal: { flex: 1, backgroundColor: colors.bg },
  });
