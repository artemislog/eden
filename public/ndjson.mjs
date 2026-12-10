export async function* readJsonLines(stream) {
  const reader=stream.getReader();const decoder=new TextDecoder();let buffer='';
  try {
    while(true){
      const {value,done}=await reader.read();buffer+=decoder.decode(value,{stream:!done});
      if(buffer.length>1000000)throw new Error('応答データが長すぎます。');
      let newline;
      while((newline=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,newline).trim();buffer=buffer.slice(newline+1);if(line)yield JSON.parse(line);}
      if(done){if(buffer.trim())yield JSON.parse(buffer);return;}
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
