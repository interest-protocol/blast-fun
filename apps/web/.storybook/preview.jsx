import { useLayoutEffect, useState } from 'react';
import '../src/app/globals.css';
import '../src/components/ui-libraries/library-csp.css';
import '../src/components/blast-ui/blast-ui.css';
import '../src/components/blast-ui/kit/kit.css';
import '../src/components/blast-ui/cursors.css';
import '../src/components/blast-ui/coin-motion.css';
import { installMotionMode, MODES, setMotionMode } from '../src/components/ui-libraries/motion-mode.ts';
import { LibraryProviders } from '../src/components/ui-libraries/LibraryProviders.tsx';
import { QueryProvider } from '../src/lib/query/provider.tsx';
import { VestingCharts } from '../src/app/(app)/vesting/VestingCharts.tsx';
import './preview.css';

// Dialogs look up the theme root on first render. Commit it before mounting any story.
function StoryRoot({ children, theme, frame, motion }) {
  const [container, setContainer] = useState(null);
  useLayoutEffect(installMotionMode, []);
  // Storybook inserts extra containers between the body and the app root.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-blast-scale', '');
    return () => root.removeAttribute('data-blast-scale');
  }, []);
  useLayoutEffect(() => { setMotionMode(motion); }, [motion]);
  return (
    <div data-blast-ui="" data-theme={theme} data-frame={frame} className="story-root" ref={setContainer}>
      {container && children}
    </div>
  );
}

const meta = {
  parameters: {
    layout: 'fullscreen',
    controls: { expanded: true },
    viewport: { options: {
      blastPhone: { name: 'Phone', styles: { width: '390px', height: '844px' } },
      blastSmall: { name: 'Small phone', styles: { width: '320px', height: '640px' } },
      blastTablet: { name: 'Tablet', styles: { width: '768px', height: '1024px' } },
      blastDesktop: { name: 'Desktop', styles: { width: '1440px', height: '900px' } },
    } },
  },
  globalTypes: {
    motion: { toolbar: { title: 'Motion', dynamicTitle: true, items: MODES } },
    theme: { toolbar: { title: 'Theme', dynamicTitle: true, items: ['light','dark'], icon: 'paintbrush' } },
  },
  initialGlobals: { theme: 'dark', motion: 'Full' },
  decorators: [
    (Story, context) => (
      <StoryRoot motion={context.globals.motion} theme={context.globals.theme} frame={context.parameters.blastFrame}>
        <LibraryProviders nonce={null}>
          <QueryProvider>
            <div data-kit="" key={context.args.example} data-example={context.args.example ?? context.parameters.exampleId}>
              {context.title.startsWith('Blocks/vesting/')
                ? <VestingCharts><Story /></VestingCharts>
                : <Story />}
            </div>
          </QueryProvider>
        </LibraryProviders>
      </StoryRoot>
    ),
  ],
};

export default meta;
