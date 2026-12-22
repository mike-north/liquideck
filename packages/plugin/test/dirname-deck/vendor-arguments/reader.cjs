// The wrapper's first argument is the directory string; the bundler's own module function would pass `exports`, an object.
module.exports = { value: [arguments.length, typeof arguments[0], typeof __dirname].join(",") };
