import assert from 'node:assert/strict';
import {renderMarkdown} from '../src/main/resources/static/js/markdown.js';

const rendered=renderMarkdown(`# Page title

## Steps

Use **safe content** and \`code\`.

- First
- Second

1. One
2. Two

| Field | Meaning |
| --- | --- |
| image | Docker image |

\`\`\`powershell
docker load -i judge.tar
\`\`\`
`,{skipFirstHeading:true});

assert.doesNotMatch(rendered,/<h1>Page title<\/h1>/);
assert.match(rendered,/<h2>Steps<\/h2>/);
assert.match(rendered,/<strong>safe content<\/strong>/);
assert.match(rendered,/<ul><li>First<\/li><li>Second<\/li><\/ul>/);
assert.match(rendered,/<ol><li>One<\/li><li>Two<\/li><\/ol>/);
assert.match(rendered,/<table><thead><tr><th>Field<\/th><th>Meaning<\/th>/);
assert.match(rendered,/<pre><code>docker load -i judge\.tar<\/code><\/pre>/);
assert.doesNotMatch(renderMarkdown('<script>alert(1)</script>'),/<script>/);
assert.doesNotMatch(renderMarkdown('[bad](javascript:alert(1))'),/href="javascript:/);
console.log('Markdown renderer tests passed');
