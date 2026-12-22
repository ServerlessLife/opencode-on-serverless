import type { Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme';
import { h } from 'vue';
import './custom.css';

// On every page: the default theme shows its own footer only on pages without a sidebar.
const footer = () =>
  h('footer', { class: 'site-footer' }, [
    h('p', [
      h('a', { href: 'https://opencode.ai' }, 'OpenCode'),
      ' is a trademark of Anomaly. This is an independent project: it is not built by the ',
      'OpenCode team and is not affiliated with, endorsed or sponsored by Anomaly. AWS and Amazon ',
      'Bedrock are trademarks of Amazon.com, Inc. or its affiliates.',
    ]),
    h('p', [
      'By ',
      h('a', { href: 'https://www.serverlesslife.com' }, 'Serverless Life'),
      '. Released under the ',
      h(
        'a',
        {
          href: 'https://github.com/ServerlessLife/opencode-on-serverless/blob/main/LICENSE',
        },
        'MPL-2.0 licence',
      ),
      '.',
    ]),
  ]);

const theme: Theme = {
  extends: DefaultTheme,
  Layout: () =>
    h(DefaultTheme.Layout, null, {
      'home-hero-info-before': () =>
        ['light', 'dark'].map((scheme) =>
          h('img', {
            class: `hero-logo on-${scheme}`,
            src: `/serverless-logo-${scheme}.svg`,
            alt: '', // the heading that follows says the name
            width: 882,
            height: 248,
          }),
        ),
      'doc-after': footer,
      'layout-bottom': () => h('div', { class: 'home-only' }, [footer()]),
    }),
};

export default theme;
