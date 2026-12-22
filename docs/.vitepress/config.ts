import { defineConfig, type HeadConfig } from 'vitepress';

const SITE = 'https://www.oc-serverless.com';
const REPOSITORY = 'https://github.com/ServerlessLife/opencode-on-serverless';
const NAME = 'OpenCode on Serverless';
const DESCRIPTION =
  'Run OpenCode coding agent sessions in your own AWS account, each in its own microVM. Serverless, one CloudFormation stack, nothing billed while sessions sleep.';

const sidebar = [
  {
    text: 'Why',
    items: [
      { text: 'What it is', link: '/why/overview' },
      { text: 'What it costs', link: '/why/costs' },
      { text: 'Alternatives', link: '/why/comparison' },
      { text: 'Status', link: '/why/status' },
    ],
  },
  {
    text: 'Guide',
    items: [
      { text: 'Quick start', link: '/guide/quick-start' },
      { text: 'Working in sessions', link: '/guide/sessions' },
      { text: 'Install', link: '/guide/install' },
      { text: 'GitHub access', link: '/guide/github-access' },
      {
        text: 'Repositories, people, settings',
        link: '/guide/repositories',
      },
      { text: 'Model keys', link: '/guide/model-keys' },
      { text: 'AWS access for the agent', link: '/guide/aws-access' },
      { text: 'Tasks from GitHub Actions', link: '/guide/tasks' },
      { text: 'Deploy from GitHub Actions', link: '/guide/deploy-from-ci' },
      { text: 'Upgrade or remove', link: '/guide/upgrade-remove' },
      { text: 'Troubleshooting', link: '/guide/troubleshooting' },
      { text: 'Configuration reference', link: '/guide/reference' },
    ],
  },
  {
    text: 'How it works',
    items: [
      { text: 'Architecture', link: '/how-it-works/architecture' },
      { text: 'Life of a session', link: '/how-it-works/session-life' },
      { text: 'Security model', link: '/how-it-works/security' },
      { text: 'Releases', link: '/how-it-works/releases' },
      { text: 'Platform limits', link: '/how-it-works/platform-limits' },
      { text: 'Design decisions', link: '/how-it-works/design-decisions' },
    ],
  },
  {
    text: 'Contributing',
    items: [
      { text: 'Development', link: '/contributing/development' },
      { text: 'Publish a release', link: '/contributing/releasing' },
    ],
  },
];

function pageUrl(relativePath: string): string {
  return `${SITE}/${relativePath.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '')}`;
}

function structuredData(page: string, title: string, description: string) {
  const url = pageUrl(page);
  if (page === 'index.md') {
    return [
      { '@type': 'WebSite', name: NAME, url },
      {
        '@type': 'SoftwareApplication',
        name: NAME,
        url,
        description,
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'AWS',
        license: 'https://www.mozilla.org/MPL/2.0/',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        author: {
          '@type': 'Organization',
          name: 'Serverless Life',
          url: 'https://www.serverlesslife.com',
        },
      },
    ];
  }
  const link = url.slice(SITE.length);
  const group = sidebar.find(({ items }) =>
    items.some((item) => item.link === link),
  );
  const first = group?.items[0];
  if (!group || !first) throw new Error(`${page} is not in the sidebar`);
  const steps = [
    { name: NAME, item: `${SITE}/` },
    { name: group.text, item: SITE + first.link },
    { name: title, item: url },
  ];
  return [
    { '@type': 'TechArticle', headline: title, description, url },
    {
      '@type': 'BreadcrumbList',
      itemListElement: steps.map((step, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        ...step,
      })),
    },
  ];
}

export default defineConfig({
  lang: 'en-US',
  title: NAME,
  description: DESCRIPTION,
  cleanUrls: true,
  lastUpdated: true,
  srcExclude: ['internal/**'],
  sitemap: { hostname: SITE },
  head: [
    [
      'link',
      { rel: 'icon', href: '/serverless-icon.svg', type: 'image/svg+xml' },
    ],
    ['link', { rel: 'icon', href: '/favicon-48.png', sizes: '48x48' }],
    ['link', { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' }],
    ['meta', { name: 'theme-color', content: '#ff7000' }],
    ['meta', { property: 'og:site_name', content: NAME }],
    ['meta', { property: 'og:image', content: `${SITE}/og.png` }],
    ['meta', { property: 'og:image:width', content: '1200' }],
    ['meta', { property: 'og:image:height', content: '630' }],
    ['meta', { property: 'og:image:alt', content: NAME }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ['meta', { name: 'twitter:site', content: '@serverlessl' }],
  ],
  // The tags that differ per page; Open Graph is also what X (Twitter) reads.
  transformHead({ page, title, description, pageData }) {
    if (page === '404.md') {
      return [['meta', { name: 'robots', content: 'noindex' }]];
    }
    const url = pageUrl(page);
    const data = {
      '@context': 'https://schema.org',
      '@graph': structuredData(page, pageData.title || title, description),
    };
    const head: HeadConfig[] = [
      ['link', { rel: 'canonical', href: url }],
      ['meta', { property: 'og:url', content: url }],
      ['meta', { property: 'og:title', content: title }],
      ['meta', { property: 'og:description', content: description }],
      [
        'meta',
        {
          property: 'og:type',
          content: page === 'index.md' ? 'website' : 'article',
        },
      ],
      ['script', { type: 'application/ld+json' }, JSON.stringify(data)],
    ];
    return head;
  },
  themeConfig: {
    siteTitle: NAME,
    logo: { light: '/logo-light.svg', dark: '/logo-dark.svg', alt: '' },
    search: { provider: 'local' },
    nav: [
      { text: 'Why', link: '/why/overview', activeMatch: '^/why/' },
      { text: 'Guide', link: '/guide/quick-start', activeMatch: '^/guide/' },
      {
        text: 'How it works',
        link: '/how-it-works/architecture',
        activeMatch: '^/how-it-works/',
      },
    ],
    sidebar,
    outline: [2, 3],
    editLink: {
      pattern: `${REPOSITORY}/edit/main/docs/:path`,
      text: 'Edit this page on GitHub',
    },
    socialLinks: [
      {
        icon: {
          svg: ['light', 'dark']
            .map(
              (scheme) =>
                `<img class="on-${scheme}" src="/author-logo-${scheme}.svg" alt="" width="22" height="26">`,
            )
            .join(''),
        },
        link: 'https://www.serverlesslife.com',
        ariaLabel: 'Serverless Life',
      },
      { icon: 'github', link: REPOSITORY },
    ],
  },
});
