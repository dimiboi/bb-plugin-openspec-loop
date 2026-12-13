const args = process.argv.slice(2);
const json = args[0] === '--json';
if (json) args.shift();
if (args.length !== 1 || args[0].startsWith('-')) process.exit(2);
const message = `Hello, ${args[0]}!`;
console.log(json ? JSON.stringify({ message }) : message);
