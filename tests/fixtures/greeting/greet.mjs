const args = process.argv.slice(2);
if (args.length !== 1 || args[0].startsWith('-')) process.exit(2);
console.log(`Hello, ${args[0]}!`);
