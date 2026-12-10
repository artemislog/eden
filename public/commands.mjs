import { matchWake } from './persona-meta.mjs';
// v2.0: 呼びかけの名前は persona-meta.mjs が正本（8人格）。名前の直後が区切りか決まった言葉のときだけ呼びかけとみなす
// （「ジャービスについて教えて」「ラファエルの機能を変えたい」は呼びかけではなく質問）。
const afterName = /^(?:$|[、,。！!?？\s]|起動|に切り替|を起動|今日|天気|予定|タスク|ニュース|ダッシュボード|おはよう|ただいま|こんにちは|こんばんは|起きて|聞こえ|お願い|状況|報告)/i;
export function parseCommand(input) {
  let text = input.trim(), mode;
  const wake = matchWake(text);
  if (wake && afterName.test(text.slice(wake.length))) {
    mode = wake.id;
    text = text.slice(wake.length).replace(/^[、,。！!\s]*(?:(?:に切り替えて|を起動して|起動して|起動)[、,。！!\s]*)?/, '');
  }
  const tabs = [['weather','天気|天候|気温|湿度'],['tasks','タスク|やること'],['calendar','カレンダー|予定'],['home','家電|リモコン|部屋'],['markets','市場|株価|為替|イーサリアム|ETH'],['news','ニュース'],['workspace','OmniHub|オムニハブ|AquaHub|GAS|開発|経営'],['strategy','作戦|戦略|参謀'],['brief','報告|ブリーフィング|ブリーフ'],['watchlist','ウォッチリスト|銘柄'],['omni','Omni|オムニ|アプリ一覧'],['workspaceProject','プロジェクト|プロジェクト'],['artemis','Artemis|アルテミスの状況|運用状況'],['studio','スタジオ|創作|アトリエ'],['overview','ダッシュボード|概要'],['dialogue','対話ログ|会話画面']];
  const display = text.match(/^(.*?)\s*(?:を)?(?:見せて|表示して|表示|開いて)[。！!\s]*$/);
  const tab = display && tabs.find(([, pattern]) => new RegExp(`^(?:${pattern})(?:を)?$`,'i').test(display[1].trim()))?.[0];
  const applianceMatch=text.match(/^(.+?)(?:の)?(?:電源を?)?(消して|切って|オフにして|つけて|点けて|オンにして)[。！!\s]*$/);
  const appliance=applianceMatch&&/(テレビ|照明|ライト)/.test(applianceMatch[1])?{
    target:applianceMatch[1].replace(/^(?:ねえ|おい)[、,\s]*/,'').replace(/[をの]\s*$/,'').trim(),
    action:/消して|切って|オフ/.test(applianceMatch[2])?'off':'on'
  }:undefined;
  const aircon=appliance?undefined:parseAircon(text);
  return { mode, text, tab:tab || undefined, ...(appliance?{appliance}:{}), ...(aircon?{aircon}:{}), handled:!!tab || (!!mode && !text) };
}
// A short "yes" right after the AI offered an appliance action runs that action. The offer is read from the AI's
// last message: a quoted phrase (「エアコンを冷房25度にして」) wins; otherwise the appliance it named.
const affirmative=/^(?:はい|うん|ええ|お願い(?:します)?|おねがい|頼む|頼みます|よろしく|そうして|それで|やって|いいよ|オッケー|ok|yes)[。！!、\s]*(?:お願い(?:します)?)?[。！!\s]*$/i;
export function followUpCommand(text,lastAssistant=''){
  if(!affirmative.test(text.trim())||!/しましょうか|ましょうか|しますか|ますか|操作できます|操作します/.test(lastAssistant))return;
  for(const [,quoted] of lastAssistant.matchAll(/[「『]([^」』]{2,40})[」』]/g)){const c=parseCommand(quoted);if(c.aircon||c.appliance)return c;}
  const sentence=lastAssistant.split(/[。？?\n]/).reverse().find(s=>/しましょうか|ましょうか|しますか|ますか/.test(s))||'';
  if(/エアコン|冷房|暖房|除湿/.test(sentence)){const mode=/暖房/.test(sentence)?'暖房':/除湿/.test(sentence)?'除湿':/冷房/.test(sentence)?'冷房':'';const room=sentence.match(/(寝室|和室|リビング)/)?.[1]||'';return parseCommand(`${room?room+'の':''}エアコンを${mode?mode+'に':'つけて'}${mode?'して':''}`);}
  if(/テレビ/.test(sentence)&&/消/.test(sentence))return parseCommand('テレビを消して');
}
// Air conditioner: deterministic phrases only, so questions such as「エアコンの電気代を教えて」stay with the AI.
const acModes=[['cool','冷房|クーラー'],['warm','暖房'],['dry','除湿|ドライ'],['blow','送風'],['auto','自動運転|自動']];
export function parseAircon(input) {
  const text=input.normalize('NFKC').replace(/^(?:ねえ|おい)[、,\s]*/,'').replace(/[。！!？?\s]+$/,'');
  const word=text.match(/エアコン|クーラー|冷房|暖房|除湿|ドライ|送風|温度|設定温度/);
  if(!word)return;
  const off=/(?:消して|切って|止めて|とめて|オフにして|停止して|off)$/i.test(text);
  const on=/(?:つけて|点けて|入れて|オンにして|かけて|起動して|動かして|運転して|on)$/i.test(text);
  const setting=/(?:にして|して|で(?:お願い)?|お願い|に変えて|へ変えて|に設定して|上げて|下げて)$/.test(text);
  if(!off&&!on&&!setting)return;
  const command={target:'エアコン',power:off?'off':'on'};
  const room=text.slice(0,word.index).replace(/(?:の|を)\s*$/,'').trim();
  if(room&&room.length<=10&&!/[、,。]/.test(room))command.target=/エアコン|クーラー/.test(word[0])?room+'エアコン':room;
  if(off)return command;
  const mode=acModes.find(([,pattern])=>new RegExp(pattern).test(text))?.[0];
  if(mode)command.mode=mode;
  const absolute=text.match(/(\d{2}(?:\.5)?)\s*(?:度|℃)/);
  const relative=text.match(/(?:(\d(?:\.5)?)\s*度)?\s*(上げて|下げて)$/);
  const sign=relative?.[2]==='上げて'?1:-1;
  if(relative?.[1])command.tempDelta=sign*Number(relative[1]);
  else if(absolute)command.temp=absolute[1];
  else if(relative&&/温度/.test(text))command.tempDelta=sign;
  // "…して" alone is too vague unless it carried a mode or temperature.
  if(!on&&!command.mode&&!command.temp&&!command.tempDelta)return;
  return command;
}
// 2026-09-29: 声の調整を声で（「シエルの声を少し低くして」「もっとゆっくり話して」「声を元に戻して」）。
// 依頼の形（〜して／〜にして／戻して）で終わるときだけ。質問（「声を低くできる？」）はAIへ回す。
export function parseVoiceChange(input,currentMode='jarvis'){
  const text=input.trim().replace(/^(?:ねえ|おい)[、,\s]*/,'');
  if(!/(?:声|話し方|喋り方|しゃべり方|話すの|喋るの|しゃべるの|話して|喋って|しゃべって|読み上げ)/.test(text))return;
  if(!/(?:して|にして|戻して|変えて|話して|喋って|しゃべって)(?:ください|くれ|ほしい|欲しい)?[。！!\s]*$/.test(text))return;
  const mode=matchWake(text,true)?.id||currentMode;
  if(/元に戻|初期値|最初の声|リセット/.test(text))return {mode,reset:true};
  const scale=/少し|ちょっと|やや|心持ち/.test(text)?0.5:/もっと|かなり|すごく|だいぶ|とても/.test(text)?1.6:1;
  const change={mode};
  if(/低く|低め|低い声/.test(text))change.pitch=-0.04*scale;
  else if(/高く|高め|高い声/.test(text))change.pitch=0.04*scale;
  if(/ゆっくり|遅く|のんびり/.test(text))change.speed=-0.1*scale;
  else if(/速く|早く|早口|テンポよく/.test(text))change.speed=0.1*scale;
  if(/男性の声|男の声|男っぽ/.test(text))change.base='jm_kumo';
  else if(/女性の声|女の声|女っぽ/.test(text))change.base='jf_alpha';
  for(const k of ['pitch','speed'])if(change[k])change[k]=Math.round(change[k]*100)/100;
  return change.pitch||change.speed||change.base?change:undefined;
}
