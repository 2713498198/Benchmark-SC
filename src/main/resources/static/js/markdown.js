function escapeHtml(value){
  return String(value)
    .replaceAll('&','&amp;')
    .replaceAll('<','&lt;')
    .replaceAll('>','&gt;')
    .replaceAll('"','&quot;')
    .replaceAll("'",'&#39;');
}

function safeHref(value){
  const href=String(value).trim();
  return /^(?:#|\/(?!\/)|https?:\/\/)/i.test(href)?escapeHtml(href):'';
}

function inlineMarkdown(value){
  return escapeHtml(value)
    .replace(/`([^`]+)`/g,'<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g,(match,label,href)=>{
      const safe=safeHref(href);
      if(!safe)return label;
      const external=/^https?:\/\//i.test(safe);
      return `<a href="${safe}"${external?' target="_blank" rel="noopener noreferrer"':''}>${label}</a>`;
    });
}

export function renderMarkdown(source,{skipFirstHeading=false}={}){
  const lines=String(source||'').replaceAll('\r\n','\n').split('\n');
  const html=[];
  let paragraph=[];
  let code=[];
  let inCode=false;
  let listType='';
  let skippedHeading=false;

  const closeList=()=>{
    if(!listType)return;
    html.push(`</${listType}>`);
    listType='';
  };
  const flushParagraph=()=>{
    if(!paragraph.length)return;
    html.push(`<p>${inlineMarkdown(paragraph.join(' '))}</p>`);
    paragraph=[];
  };
  const closeParagraphAndList=()=>{
    flushParagraph();
    closeList();
  };

  for(let index=0;index<lines.length;index++){
    const line=lines[index];
    if(inCode){
      if(/^\s*```/.test(line)){
        html.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
        code=[];
        inCode=false;
      }else{
        code.push(line);
      }
      continue;
    }

    const fence=line.match(/^\s*```/);
    if(fence){
      closeParagraphAndList();
      inCode=true;
      continue;
    }

    if(!line.trim()){
      closeParagraphAndList();
      continue;
    }

    const tableSeparator=lines[index+1]?.trim();
    if(/^\|.*\|$/.test(line.trim())&&/^\|(?:\s*:?-{3,}:?\s*\|)+$/.test(tableSeparator||'')){
      closeParagraphAndList();
      const cells=row=>row.trim().replace(/^\||\|$/g,'').split('|').map(cell=>cell.trim());
      html.push('<div class="table-scroll"><table><thead><tr>');
      for(const cell of cells(line))html.push(`<th>${inlineMarkdown(cell)}</th>`);
      html.push('</tr></thead><tbody>');
      index+=2;
      while(index<lines.length&&/^\|.*\|$/.test(lines[index].trim())){
        html.push('<tr>');
        for(const cell of cells(lines[index]))html.push(`<td>${inlineMarkdown(cell)}</td>`);
        html.push('</tr>');
        index++;
      }
      html.push('</tbody></table></div>');
      index--;
      continue;
    }

    const heading=line.match(/^(#{1,4})\s+(.+)$/);
    if(heading){
      closeParagraphAndList();
      const level=heading[1].length;
      if(skipFirstHeading&&!skippedHeading&&level===1){
        skippedHeading=true;
        continue;
      }
      html.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
      continue;
    }

    if(/^\s*(?:---+|\*\*\*+)\s*$/.test(line)){
      closeParagraphAndList();
      html.push('<hr>');
      continue;
    }

    const unordered=line.match(/^\s*[-*]\s+(.+)$/);
    const ordered=line.match(/^\s*\d+\.\s+(.+)$/);
    if(unordered||ordered){
      flushParagraph();
      const nextType=unordered?'ul':'ol';
      if(listType!==nextType){
        closeList();
        html.push(`<${nextType}>`);
        listType=nextType;
      }
      html.push(`<li>${inlineMarkdown((unordered||ordered)[1])}</li>`);
      continue;
    }

    const quote=line.match(/^\s*>\s*(.+)$/);
    if(quote){
      closeParagraphAndList();
      html.push(`<blockquote>${inlineMarkdown(quote[1])}</blockquote>`);
      continue;
    }

    closeList();
    paragraph.push(line.trim());
  }

  if(inCode)html.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
  closeParagraphAndList();
  return html.join('');
}
