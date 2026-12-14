import { fileURLToPath } from 'node:url';

const path = (file) => fileURLToPath(new URL(file, import.meta.url));

const meta = {
  stories: ['./generated/*.stories.jsx', './*.stories.jsx'],
  framework: '@storybook/react-vite',
  staticDirs: ['../public'],
  core: { disableTelemetry: true },
  typescript: { reactDocgen: false },
  async viteFinal(config) {
    const { mergeConfig } = await import('vite');
    return mergeConfig(config, {
      cacheDir: path('../.storybook-cache'),
      resolve: {
        dedupe: ['react', 'react-dom'],
        alias: {
          'next/link': path('./navigation.jsx'),
          'next/navigation': path('./navigation.jsx'),
          '#web/components/social/app-home/bridge/BridgeLive.tsx': path('./bridge.jsx'),
          '#web': path('../src'),
        },
      },
      build: { sourcemap: false },
    });
  },
};

export default meta;
