import React from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { useFonts } from 'expo-font';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SettingsProvider, useSettings } from '../state/SettingsContext';
import { AppLockProvider, useAppLock } from '../state/AppLockContext';
import { LockScreen } from '../components/LockScreen';
import { DialogProvider } from '../components/Dialog';
import { font } from '../theme';
import { useTheme } from '../theme/styles';

/** Fast splash-bakgrunn (brand-navy). Vises til innstillinger og fonter er klare. */
const SPLASH_BG = '#0b1d3a';

export default function RootLayout() {
  // JetBrainsMono Nerd Font brukes til både tekst og ikoner.
  const [fontsLoaded, fontError] = useFonts({
    [font.regular]: require('../../assets/fonts/JetBrainsMonoNerdFont-Regular.ttf'),
    [font.bold]: require('../../assets/fonts/JetBrainsMonoNerdFont-Bold.ttf'),
  });

  return (
    <SafeAreaProvider>
      <SettingsProvider>
        <DialogProvider>
          <AppLockProvider>
            <Root fontsLoaded={fontsLoaded} fontError={fontError} />
          </AppLockProvider>
        </DialogProvider>
      </SettingsProvider>
    </SafeAreaProvider>
  );
}

function Root({ fontsLoaded, fontError }: { fontsLoaded: boolean; fontError: Error | null }) {
  const { ready } = useSettings();
  const { ready: lockReady } = useAppLock();

  React.useEffect(() => {
    if (fontError) {
      // Ikonene er Nerd Font-glyfer, så uten fonten blir de uleselige. Logg
      // feilen så den er synlig i loggen, men la appen starte likevel.
      console.warn('[RootLayout] Fonter kunne ikke lastes:', fontError);
    }
  }, [fontError]);

  // Vent til lagrede innstillinger (inkl. tema) er lest, så vi slipper et
  // blink av feil tema. Fonter kan feile uten å blokkere oppstart.
  if (!ready || !lockReady || (!fontsLoaded && !fontError)) {
    return <View style={{ flex: 1, backgroundColor: SPLASH_BG }} />;
  }

  return <RootNavigator />;
}

function RootNavigator() {
  const { colors, isDark } = useTheme();
  const { t } = useSettings();
  const { locked } = useAppLock();

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          headerTitleStyle: { fontFamily: font.bold, fontSize: 15 },
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        {/* Fanene (Miljøer, Containere, Stacker, Innstillinger) har egen header. */}
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="connect" options={{ headerShown: false }} />
        <Stack.Screen name="container/[id]" options={{ title: t('nav_container') }} />
        <Stack.Screen name="logs/[id]" options={{ title: t('nav_logs') }} />
        <Stack.Screen name="create-stack" options={{ title: t('nav_createStack') }} />
        <Stack.Screen name="edit-stack" options={{ title: t('stack_editTitle') }} />
        <Stack.Screen name="files/[id]" options={{ title: t('files_title') }} />
        <Stack.Screen name="exec/[id]" options={{ title: t('exec_title') }} />
        <Stack.Screen name="terminal/[id]" options={{ title: t('terminal_title') }} />
        <Stack.Screen name="activity" options={{ title: t('nav_activity') }} />
        <Stack.Screen name="backup-edit" options={{ title: t('automate_backupEditTitle') }} />
        <Stack.Screen name="stack-deploys" options={{ title: t('stack_deploys_title') }} />
        <Stack.Screen name="stack-deploy-log" options={{ title: t('stack_deploy_logTitle') }} />
      </Stack>
      {locked ? <LockScreen /> : null}
    </>
  );
}
