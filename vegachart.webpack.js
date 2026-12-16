// Standalone build for the vegaChart demo bundle — the full example
// webpack.config.js currently fails on unrelated entries (missing
// script-loader), so this builds just assets/vegachart.bundle.js:
//   npx webpack --config vegachart.webpack.js
const path = require("path")
const webpack = require("webpack")

module.exports = {
  context: __dirname,
  mode: "production",
  entry: { vegachart: path.resolve(__dirname, "example/exampleVegaChart.js") },
  output: {
    path: path.resolve(__dirname, "example/assets"),
    publicPath: "/assets/",
    filename: "[name].bundle.js",
    assetModuleFilename: "[name][ext]"
  },
  resolveLoader: {
    modules: [path.resolve(__dirname, "node_modules"), "node_modules"]
  },
  plugins: [
    new webpack.DefinePlugin({
      "process.env.BABEL_ENV": "undefined",
      "process.env.NODE_ENV": JSON.stringify("production")
    })
  ],
  module: {
    rules: [
      {
        test: /\.js$/,
        include: [
          path.resolve(__dirname, "src"),
          path.resolve(__dirname, "index.js"),
          path.resolve(__dirname, "example/exampleVegaChart.js")
        ],
        loader: "babel-loader"
      },
      { test: /\.css$/, use: ["style-loader", "css-loader"] },
      { test: /\.scss$/, use: ["style-loader", "css-loader", "sass-loader"] },
      { test: /\.ttf$/, type: "asset/resource" }
    ]
  }
}
