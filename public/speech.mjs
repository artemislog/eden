export function speechSafeText(text){
  return String(text||'')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/gi,'$1')
    .replace(/https?:\/\/\S+/gi,'')
    .replace(/(?:[A-Za-z]:\\|\\\\)[^\s。！？]+/g,'')
    .replace(/[*#`_]/g,'')
    .replace(/[ \t]{2,}/g,' ')
    .trim();
}
