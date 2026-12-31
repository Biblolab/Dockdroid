import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import {
  CODE_MIRROR_CSS,
  CODE_MIRROR_JS,
  CODE_MIRROR_PROPERTIES_MODE,
  CODE_MIRROR_YAML_MODE,
} from './composeEditorHtml';
import { alpha } from '../theme';
import type { Palette } from '../theme/palettes';
import { useTheme } from '../theme/styles';

interface Props {
  value: string;
  onChangeText: (value: string) => void;
  language: 'yaml' | 'properties';
  placeholder?: string;
  readOnly?: boolean;
  height?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

function scriptJson(value: string): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function buildHtml(
  colors: Palette,
  initialValue: string,
  language: 'yaml' | 'properties',
  placeholder: string | undefined,
  readOnly: boolean,
): string {
  const css = `${CODE_MIRROR_CSS}
html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; background: ${colors.bg}; }
.CodeMirror {
  height: 100%;
  background: ${colors.bg};
  color: ${colors.text};
  font-family: monospace;
  font-size: 13px;
  line-height: 1.45;
  padding-top: 4px;
}
.CodeMirror-scroll { padding-bottom: 24px; }
.CodeMirror-gutters { background: ${colors.surface}; border-right: 1px solid ${colors.border}; }
.CodeMirror-linenumber { color: ${colors.textMuted}; }
.CodeMirror-cursor { border-left: 2px solid ${colors.accent}; }
.CodeMirror-selected { background: ${alpha(colors.accent, 0.22)}; }
.CodeMirror-focused .CodeMirror-selected { background: ${alpha(colors.accent, 0.3)}; }
.CodeMirror-activeline-background { background: ${alpha(colors.accent, 0.06)}; }
.CodeMirror-placeholder { color: ${colors.textMuted}; }
.cm-s-default .cm-keyword { color: ${colors.accent}; }
.cm-s-default .cm-atom { color: ${colors.amber}; }
.cm-s-default .cm-number { color: ${colors.amber}; }
.cm-s-default .cm-string { color: ${colors.green}; }
.cm-s-default .cm-string-2 { color: ${colors.green}; }
.cm-s-default .cm-comment { color: ${colors.textMuted}; font-style: italic; }
.cm-s-default .cm-variable { color: ${colors.text}; }
.cm-s-default .cm-variable-2 { color: ${colors.accent}; }
.cm-s-default .cm-property { color: ${colors.accent}; }
.cm-s-default .cm-def { color: ${colors.green}; }
.cm-s-default .cm-meta { color: ${colors.amber}; }
.cm-s-default .cm-punctuation { color: ${colors.textDim}; }
.cm-s-default .cm-error { color: ${colors.red}; }
`;
  const mode = language === 'yaml' ? 'yaml' : 'properties';
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<style>${css}</style>
</head>
<body>
<textarea id="editor"></textarea>
<script>${CODE_MIRROR_JS}</script>
<script>${CODE_MIRROR_YAML_MODE}</script>
<script>${CODE_MIRROR_PROPERTIES_MODE}</script>
<script>
(function () {
  var editor = CodeMirror.fromTextArea(document.getElementById('editor'), {
    mode: ${scriptJson(mode)},
    lineNumbers: true,
    lineWrapping: true,
    indentUnit: 2,
    tabSize: 2,
    viewportMargin: 20,
    placeholder: ${scriptJson(placeholder || '')},
    readOnly: ${readOnly ? "'nocursor'" : 'false'}
  });
  editor.setValue(${scriptJson(initialValue)});
  editor.on('change', function () {
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'change', value: editor.getValue() }));
  });
  window.__setValue = function (value) {
    if (editor.getValue() === value) return;
    editor.setValue(value);
  };
  window.__setReadOnly = function (flag) {
    editor.setOption('readOnly', flag ? 'nocursor' : false);
  };
  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'ready' }));
})();
</script>
</body>
</html>`;
}

export function CodeEditor({
  value,
  onChangeText,
  language,
  placeholder,
  readOnly = false,
  height = 240,
  style,
  testID,
}: Props) {
  const { colors } = useTheme();
  const webRef = useRef<WebView>(null);
  const readyRef = useRef(false);
  const lastEmittedRef = useRef(value);

  const [html] = useState(() => buildHtml(colors, value, language, placeholder, readOnly));

  useEffect(() => {
    if (!readyRef.current) return;
    if (value === lastEmittedRef.current) return;
    lastEmittedRef.current = value;
    webRef.current?.injectJavaScript(`window.__setValue(${scriptJson(value)}); true;`);
  }, [value]);

  useEffect(() => {
    if (!readyRef.current) return;
    webRef.current?.injectJavaScript(`window.__setReadOnly(${readOnly ? 'true' : 'false'}); true;`);
  }, [readOnly]);

  function onMessage(event: WebViewMessageEvent) {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as { type?: string; value?: string };
      if (msg.type === 'ready') {
        readyRef.current = true;
        if (value !== lastEmittedRef.current) {
          lastEmittedRef.current = value;
          webRef.current?.injectJavaScript(`window.__setValue(${scriptJson(value)}); true;`);
        }
      } else if (msg.type === 'change' && typeof msg.value === 'string') {
        lastEmittedRef.current = msg.value;
        onChangeText(msg.value);
      }
    } catch {
      // ignore malformed bridge messages
    }
  }

  return (
    <View
      style={[
        styles.wrap,
        { height, borderColor: colors.border, backgroundColor: colors.bg },
        style,
      ]}
      testID={testID}
    >
      <WebView
        ref={webRef}
        source={{ html }}
        originWhitelist={['*']}
        onMessage={onMessage}
        style={[styles.webView, { backgroundColor: colors.bg }]}
        javaScriptEnabled
        domStorageEnabled={false}
        overScrollMode="never"
        setBuiltInZoomControls={false}
        setDisplayZoomControls={false}
        textZoom={100}
        keyboardDisplayRequiresUserAction={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderWidth: 1,
    borderRadius: 10,
    overflow: 'hidden',
  },
  webView: { flex: 1 },
});
