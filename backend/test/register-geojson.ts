// Lets Node load .geojson through require(), as the esbuild "json" loader does in the deployed bundle.
require.extensions['.geojson'] = require.extensions['.json']
