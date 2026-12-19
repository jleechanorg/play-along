import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync('dist/index.html','utf8');
const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
if(!scripts.length) throw new Error('no inline script');
for(const s of scripts) new vm.Script(s);
JSON.parse(readFileSync('evals/playalong-fixtures.json','utf8'));
for(const needle of ['child-taps','quota-status','MAX_CHAT_ROWS','interestGame','overrideGame','storyText','child-story','Say this','Live coach turns left today: checking']) if(!html.includes(needle)) throw new Error('missing '+needle);
console.log('JS syntax + fixtures OK');
