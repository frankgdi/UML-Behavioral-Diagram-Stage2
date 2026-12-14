import { orderedLoopBounds } from '../../shared/loopBounds.js';
// Parser from raweggwithsalt/pretty-sequence-diagrams, commit 3db4688 (renderer.js).
const terminals=new Set(['0','◉','C','©']);
const chains=new Set(['>>','alt','par']);
const fragments=new Set(['neg','critical','opt','break','assert','ignore','consider','loop']);
const reserved=new Set([...terminals,...chains,...fragments,'seq','strict','ref','raise','fork','join','pseudo','entry','exit','do']);
export function parse(source){
  const tokens=[];const re=/\s*(>>|[\p{L}_][\p{L}\p{N}_]*|\d+|[◉©]|[^\s])/uy;let pos=0;
  while(pos<source.length){if(!source.slice(pos).trim())break;re.lastIndex=pos;const m=re.exec(source);if(!m)throw Error('Invalid token at '+pos);tokens.push({v:m[1],start:re.lastIndex-m[1].length,end:re.lastIndex});pos=re.lastIndex;}
  let p=0;const peek=()=>tokens[p]?.v;const fail=m=>{throw Error(m+' at character '+(tokens[p]?.start+1||source.length+1));};
  function take(v){if(peek()!==v)fail('Expected '+v);return tokens[p++];}
  function id(){const v=peek();if(!v||!/^\p{L}|^_/u.test(v)||reserved.has(v))fail('Expected an interaction/reference identifier');p++;return v;}
  // Conditions are opaque strings, with nested parentheses/brackets and quoted strings allowed.
  function guardList(){const start=take('[').end;let i=start,stack=[],quote='',escape=false,parts=[],part=start;
    for(;i<source.length;i++){const c=source[i];if(quote){if(escape)escape=false;else if(c==='\\')escape=true;else if(c===quote)quote='';continue;}if(c==='"'||c==="'"){quote=c;continue;}if('([{'.includes(c)){stack.push(c);continue;}if(c===']'&&stack.length===0){parts.push(source.slice(part,i).trim());break;}if(')]}'.includes(c)){if(stack.pop()!==({')':'(',']':'[','}':'{'}[c]))fail('Mismatched condition delimiters');}else if(c===','&&stack.length===0){parts.push(source.slice(part,i).trim());part=i+1;}}
    if(i>=source.length||parts.some(x=>!x))fail('Invalid or missing condition');while(p<tokens.length&&tokens[p].start<=i)p++;return parts;
  }
  const message=id=>({kind:'message',id});const fragment=(op,operands,extra={})=>({kind:'fragment',op,operands,...extra});
  const seq=(...items)=>({kind:'sequence',items});
  function expr(){let first=s();if(!chains.has(peek()))return first;const op=peek();p++;let guards=[];if(op==='alt'&&peek()==='['){guards=guardList();if(guards.length!==2)fail('alt requires exactly two conditions in its bracket');}const operands=[first,s()];while(peek()===op){p++;operands.push(s());}if(chains.has(peek()))fail('Mixed chain operators require parentheses');return fragment(op==='>>'?'strict':op,operands,{guards});}
  function s(){const v=peek();if(terminals.has(v)){p++;return {kind:'terminal',value:v};}if(v==='ref'){p++;return {kind:'ref',name:id()};}if(v==='('){p++;if(fragments.has(peek())){const op=peek();p++;let guards=[],filter=[],bounds='';if(op==='loop'&&peek()==='('){p++;const num=()=>{const a=peek();if(!/^\d+$/.test(a??'')&&a!=='*')fail('Expected loop bound');p++;return a;};let a=num(),b;if(peek()===','){p++;b=num();if(!orderedLoopBounds(a,b))fail('Invalid loop bounds');}bounds=b===undefined?'0,'+a:a+','+b;take(')');}if(['opt','break','assert'].includes(op)||(op==='loop'&&peek()==='[')){guards=guardList();if(guards.length!==1)fail('Expected one condition');}if(['ignore','consider'].includes(op)){take('[');filter.push(id());while(peek()===','){p++;filter.push(id());}take(']');}take(':');const body=expr();take(')');return fragment(op,[body],{guards,filter,bounds});}if(peek()==='[')fail('Diagram attributes are not defined for the SD subset');const body=expr();take(')');return body;}
    const ids=[id()];while(peek()==='seq'){p++;ids.push(id());}if(!['.','strict'].includes(peek()))fail('Expected . or strict after interaction');const connector=peek();p++;const rest=s();const head=ids.length===1?message(ids[0]):fragment('seq',ids.map(message));return {...seq(head,rest),connector};
  }
  const ast=expr();if(p!==tokens.length)fail('Unexpected '+peek());return ast;
}

