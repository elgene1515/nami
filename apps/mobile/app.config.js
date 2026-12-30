// Online builds (NAMI_ONLINE=1) leave out the plain-http plugin.
module.exports = ({ config }) => ({
  ...config,
  plugins:
    process.env.NAMI_ONLINE === '1'
      ? (config.plugins ?? []).filter((p) => (Array.isArray(p) ? p[0] : p) !== './plugins/with-plain-http')
      : config.plugins,
});