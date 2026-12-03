module.exports = ({ config }) => ({
  ...config,

  slug: process.env.EXPO_SLUG ?? config.slug,

  owner: process.env.EXPO_OWNER ?? config.owner,

  extra: {
    ...config.extra,

    eas: { projectId: process.env.EAS_PROJECT_ID ?? config.extra?.eas?.projectId },
  },
});
