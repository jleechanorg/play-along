// Pure PlayAlong logic extracted verbatim from dist/index.html (Expo logic port).
// No React, DOM, storage, or network dependencies. Parity: app/tests/logic-parity.test.mjs
export interface Flex { minutes?: number; energy?: 'calm' | 'big'; materials?: string; mode?: 'no-toy'; months?: number; interest?: string; noMaterials?: boolean; zeroPrep?: boolean; }
export interface LogicState { flex?: Flex; intake?: { interest?: string }; variant?: number; start: number; storyVariant?: number; ageMonths?: number; ageKnown?: boolean; outcome?: 'alone' | 'help' | 'notyet'; constraints?: string; }
export interface Game { track: number; title: string; prompt: string; script: string; watch: string; why: string; }
export interface FlexibleGame extends Game { r: number; variant: number; cycle: number; flex: Flex & { interest: string }; }


export function parseMonths(raw: string): number | null{
  const t=raw.trim().toLowerCase().replace(/^(my(?: child| baby) is|they are|they’re|they're|he is|she is)\s+/,'')
    .replace(/^(just turned|nearly|almost)\s+/,'').replace(/\s+(old|nearly)$/,'').replace(/^a year and a half$/,'1 and a half years').replace(/^a year$/,'1 year').replace(/[.!?]+$/,'').trim()
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/g,
      x=>String(1+['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen','twenty'].indexOf(x)));
  if(/^([123])(?:\.5)?$/.test(t))return Number(t)*12;
  const compound=t.match(/^(\d+(?:\.\d+)?)\s*(?:years?|yrs?|y)(?:\s*(?:and\s+)?(\d+)\s*(?:months?|mos?|m))?$/);
  if(compound)return Number(compound[1])*12+Number(compound[2]??0);
  const half=t.match(/^(\d) and a half(?: years?)?$/);
  if(half)return Number(half[1])*12+6;
  const month=t.match(/^(\d+)(?:\s*(?:months?|mos?|m))?$/);
  return month?Number(month[1]):null;
}

/** Age mentioned anywhere in a natural sentence, e.g. "shes 14 months,
 * quieter please" -> 14, "He's 2 and only says a few words" -> 24. */
export function parseAgeMonths(raw: string): number | null {
  const t = String(raw || '').toLowerCase().replace(/[’‘]/g, "'");
  const months = t.match(/\b(\d{1,2})[-\s]*(?:months?|mos?)\b/);
  if (months) { const n = Number(months[1]); if (n >= 1 && n <= 60) return n; }
  const years = t.match(/\b(\d(?:\.\d)?)[-\s]*(?:years?|yrs?)\b/);
  if (years) return Math.round(Number(years[1]) * 12);
  const half = t.match(/\b(?:he's|she's|hes|shes|he is|she is|they're|they are|just turned|turned)\s+(one|two|three)\s+and a half\b/);
  if (half) return ({ one: 18, two: 30, three: 42 } as Record<string, number>)[half[1]];
  if (/\b(?:second birthday|turned two|just turned 2)\b/.test(t)) return 24;
  if (/\b(?:third birthday|turned three|just turned 3)\b/.test(t)) return 36;
  if (/\b(?:first birthday|turned one|just turned 1)\b/.test(t)) return 12;
  const bare = t.match(/\b(?:he's|she's|hes|shes|he is|she is|they're|they are|my (?:child|kid|baby|son|daughter) is|just turned|turned)\s+(\d)\b(?!\s*(?:min|minute))/);
  if (bare) { const n = Number(bare[1]); if (n >= 1 && n <= 4) return n * 12; }
  const word = t.match(/\b(?:he's|she's|he is|she is|just turned|turned)\s+(one|two|three)\b/);
  if (word) return ({ one: 12, two: 24, three: 36 } as Record<string, number>)[word[1]];
  return parseMonths(raw);
}

/** Durable play constraints named in a message, as a short parent-readable
 * string that persists across turns ("quieter; no materials; 2 minutes"). */
export function parseConstraints(note: string): string {
  const low = String(note || '').toLowerCase();
  const out: string[] = [];
  if (/\b(?:quieter|quiet|calm|calmer|hushed|wind down|overstimulated|sleepy|tired|baby (?:is )?sleeping|baby (?:is )?napping|sibling (?:is )?(?:sleeping|napping)|whisper)\b/.test(low)) out.push('quieter');
  if (/\b(?:no materials|no toys?|nothing to play with|without (?:a |any )?(?:toys?|materials)|no props?|waiting room|just our hands and voices|hands and voices only)\b/.test(low)) out.push('no materials');
  const mins = low.match(/\b(\d{1,2})\s*(?:min|minute)/);
  if (mins) out.push(`${Math.min(30, Math.max(1, Number(mins[1])))} minutes`);
  return out.join('; ');
}
export function mergeConstraints(prev: string | undefined, note: string): string | undefined {
  const low = String(note || '').toLowerCase();
  const set = new Set((prev || '').split(';').map(s => s.trim()).filter(Boolean));
  if (/\b(?:louder|big energy|wired|hyper|bouncy)\b/.test(low)) set.delete('quieter');
  if (/\b(?:we have|only have|using)\b[^.]*\b(?:blocks?|cups?|socks?|pillows?|balls?|books?|spoon|bowl|blanket|cardboard)\b/.test(low)
    && !/\bno materials\b/.test(low)) set.delete('no materials');
  for (const c of parseConstraints(note).split(';').map(s => s.trim()).filter(Boolean)) {
    if (c.endsWith('minutes')) for (const x of [...set]) if (x.endsWith('minutes')) set.delete(x);
    set.add(c);
  }
  return set.size ? [...set].join('; ') : undefined;
}

export function interestItems(t?: string | null): string[]{
 const cleaned=String(t||'').toLowerCase().replace(/^(she|he|they|my child|my kid)\s+(loves?|likes?|is into)\s+/,'').replace(/^(loves?|likes?)\s+/,'');
 const items=cleaned.split(/,|\band\b/).map(x=>x.trim().replace(/^(making|playing with|playing)\s+/,'')
   .replace(/\s+(?:no materials|no toys?|quieter|quiet|this time|again please|again)$/,'').replace(/[.!?]+$/,''))
  .filter(x=>x&&!/^(skip|none|not sure|it|that|this|together|playing together|no materials|no toys?|quieter|a little story.*|story this time)$/.test(x));
 return [...new Set(items)].slice(0,3).length?[...new Set(items)].slice(0,3):['a favorite toy'];
}

/** Clean an explicit interest candidate, or reject it. Story/again/
 * quieter/outcome/constraint phrases are instructions about HOW to play,
 * never a new interest: "turn it into a little story this time" and
 * "not into it, no materials" must not overwrite dinosaurs. */
export function cleanInterestCandidate(raw: string): string | null {
 let x=String(raw||'').trim().toLowerCase()
   .replace(/\bwhat can we play\b.*$/,'').replace(/\bwhat (?:game|should we play)\b.*$/,'')
   .split(/[.?!]\s+/)[0].replace(/[.!?]+$/,'').trim();
 x=x.split(/\b(?:quieter|quiet please|no materials|no toys?|only have|we have|just have|this time|again please|for \d+\s*(?:min|minute)|\d+\s*(?:min|minute)|in a waiting room|with no toys?|baby (?:is )?sleeping)\b/)[0]
   .replace(/[,;]+$/,'').trim();
 x=x.replace(/^(?:playing with|playing|making)\s+/,'').replace(/\s+(?:now|please|today)$/,'').trim();
 if(!x||x.length<2)return null;
 if(/^(?:it|that|this|the game|playing|together|a little story|a story|story|a game|a song|again|quieter|no materials|no toys?|not yet|did it alone|with help)\b/.test(x))return null;
 if(/\b(?:this time|no materials|not into it)\b/.test(x))return null;
 if(/^(?:i|i'm|im|my|me|we|our)\b/.test(x))return null;
 if(/\b(?:failing|failed|failure|guilty|guilt|terrible|awful|bad parent|lap|leaning|feel like|feeling)\b/.test(x))return null;
 return x.slice(0,120);
}

export function interestUpdate(note: string): string | null{
 const t=String(note||'').trim();
 if(/\b(?:not|never|isn't|aren't|doesn't|does not|don't|no longer)\s+(?:really\s+)?(?:into|loves?|likes?|interested in)\b/i.test(t))return null;
 const m=t.match(/^(?:update|change|set)(?:\s+(?:her|his|their))?\s+interest(?:\s+to|\s+is)?\s+(.+)$/i)
  ||t.match(/\b(?:she|he|they|my (?:child|kid|son|daughter|toddler|baby)(?:\s+is)?|my \d+[-\s]*(?:year|month)s?[-\s]old(?:\s+(?:child|kid|son|daughter|toddler))?|\d+[-\s]*(?:year|month)s?[-\s]old|toddler|baby)\s+(?:now\s+|really\s+)?(?:loves?|likes?|is into|are into|obsessed with)\s+(.+)$/i)
;
 if(!m)return null;
 const interest=cleanInterestCandidate(m[1].split(/,?\s+we (?:only )?have\b|\s+and \d+\s*(?:min|minute)/i)[0]);
 return interest&&!dangerousThing(interest)?interest:null;
}

export function heroEmoji(t?: string | null): string{const x=String(t||'').toLowerCase();return /dino/.test(x)?'🦕':/block|build/.test(x)?'🧱':/soup|cook|kitchen/.test(x)?'🍲':/car|truck|train/.test(x)?'🚗':/bubble|water|puddle|splash/.test(x)?'🫧':/cat|kitten/.test(x)?'🐱':/song|sing|music|dance/.test(x)?'🎵':/book|story/.test(x)?'📖':/ball/.test(x)?'⚽':/dog|puppy/.test(x)?'🐶':/bird/.test(x)?'🐦':/fish|shark|whale/.test(x)?'🐠':/plane|rocket|space/.test(x)?'🚀':/sock|shoe/.test(x)?'🧦':'🌈';}

export function disengagedSignal(note: string): boolean{if(/happily|smiling|laughing|kept playing|kept building|reaching for|no to stopping|wants more|asking for more|never looked away|loves it/i.test(String(note)))return false;return /\b(?:isn'?t|is not|not|won'?t|doesn'?t|does not|never)\s+(?:playing|interested|touching|touch|using|looking at|into it)\b|\bignoring\b|\blost interest\b|\b(?:dropped|pushed|closed) (?:it|that|the (?:toy|bin|book|spoon))\b|\bpush(?:es|ed)? (?:it|that|the \w+) away\b|\b(?:walked|wandered|crawled|ran|went) (?:away|off)\b|\bwandering (?:off|away)\b|\b(?:walked|crawled|ran|wandered) to the (?:window|door|kitchen|couch|rug)\b|\bturned (?:her |his |their )?back\b|\bturned away\b|\ball done\b|\bstop please\b|\bsaid ["']?no\b|\bno (?:blocks|read|more)\b|\bboring\b|\bwants? to be held\b|\bfussed\b|\bshakes? (?:her|his|their) head\b|\bsays? done\b|\bsaying stop\b|\bgets up and leaves\b|\b(?:staring|glazed|zoned out)\b|\blay(?:ing)? on the (?:rug|floor)\b|\bsquirming away\b|\bwants? down\b|\b(?:shoved|pushed|knocked|swept) [^.,;]{0,30}\baside\b[^.]*\b(?:instead|away|crawled|walked|wandered)\b|\b(?:crawled|walked|wandered|ran|went|headed) (?:toward|towards|over to)\b[^.]*\binstead\b|\bdid ?n[o']t even look\b|\bnever (?:even )?looked(?! away)\b|\b(?:gazed|staring) at the (?:ceiling|fan|wall|window)\b|\bone glance and (?:wandered|walked|went|turned)\b|\bsaid no thanks to the\b|\b(?:that|it) (?:did ?n[o']t|does ?n[o']t|did not|does not) work\b|\bnot working\b|\btoo (?:complicated|complex|hard)\b|\bdid ?n[o']t work\b/i.test(String(note));}

export function noMaterialsSignal(note: string): boolean{return /\b(?:no materials|no toys?|nothing to play with|without (?:a |any )?(?:toys?|materials)|no props?|waiting room|just our hands and voices|hands and voices only)\b/i.test(String(note));}
export function waitingRoomSignal(note: string): boolean{return /\bwaiting room\b/i.test(String(note));}
/** Constraint pivot (no materials / waiting room), NOT child disengagement. */
export function noToySignal(note: string): boolean{return disengagedSignal(note)||noMaterialsSignal(note);}

export function parseFlex(note: string): Flex{
 const t=String(note||''),low=t.toLowerCase(),flex: Flex = {};
 const mins=low.match(/\b(\d{1,2})\s*(?:min|minute)/);const wordMins={two:2,three:3,four:4,five:5,ten:10,fifteen:15,twenty:20,thirty:30};const spelled=low.match(/\b(two|three|four|five|ten|fifteen|twenty|thirty)\s*(?:min|minute)/);if(mins&&!/\b(?:leave|leaving|in \d+ minutes we|minutes to leave)\b/.test(low))flex.minutes=Math.min(30,Math.max(1,Number(mins[1])));else if(spelled)flex.minutes=wordMins[spelled[1] as keyof typeof wordMins];
 if(/\b(?:tired|sleepy|nap|napping|calm|calmer|quiet|quieter|hushed|wind down|overstimulated|baby (?:is )?sleeping|baby (?:is )?napping|sibling (?:is )?(?:sleeping|napping)|whisper\w*)\b/.test(low))flex.energy='calm';
 else if(/\b(?:wired|hyper|bouncy|bouncing off the walls|wiggly|full of energy|lots of energy|more energy|needs? to move)\b/.test(low))flex.energy='big';
 const mat=/\b(?:just|only) (?:wants?|turned|a minute)\b/.test(low)?null:low.match(/\b(?:only have|we have|just have|using|with only|only|just)\s+([^.,;]+)/);
 if(mat&&!/^\s*(?:\d+\s*(?:min|minute)|a minute)/.test(mat[1])&&!dangerousThing(mat[1])&&/\b(?:socks?|pillows?|cardboard|scarf|paper plates?|blanket|cushions?|washcloth|napkins?|cups?|blocks?|balls?|books?|cloth|towel|spoon|bowl|stuffed|toys?|boots?|cape|voice|hands?)\b/.test(mat[1]))flex.materials=mat[1].trim().replace(/^(?:is|are)\s+/,'').replace(/\s+and\s+(?:\d+\s*(?:min|minute).*)$/,'').replace(/\s+(?:at|in) [^ ]+ (?:house|room).*$/,'').replace(/\s+and (?:she|he|they) (?:is|are).*$/,'').replace(/\s+to fill.*$/,'').slice(0,60);
 if(!flex.materials&&/\bonly\b/.test(low)){
   const found=['socks','pillows','cushions','blanket','cardboard','cups','blocks','books','spoon','bowl','scarf','towel','washcloth','napkins','paper plates','boots','cape']
     .filter(w=>new RegExp('\\b'+w.replace(/s$/,'s?')+'\\b').test(low));
   if(found.length)flex.materials=found.join(' and ');
 }
 if(/\b(?:zero prep|no prep|no setup|nothing to (?:fetch|get|find)|one hand|one-handed|hands? (?:are )?full|holding (?:the )?baby|can'?t (?:get up|fetch|grab))\b/i.test(low)){flex.zeroPrep=true;flex.mode='no-toy';flex.noMaterials=true;delete flex.materials;}
 if(/\b(?:melting down|melted down|meltdown|inconsolable|10 seconds|ten seconds)\b/i.test(low)){flex.mode='no-toy';flex.energy='calm';}
 if(noToySignal(t)||/\b(?:no materials|no toys?|nothing to play with|without (?:a |any )?(?:toys?|materials)|no props?)\b/.test(low)){flex.mode='no-toy';flex.noMaterials=true;delete flex.materials;}
 const ageM=parseAgeMonths(t);
 if(ageM!==null&&ageM>=6&&ageM<=48)flex.months=Math.min(36,ageM);
 const upd=interestUpdate(t);if(upd)flex.interest=upd;
 return flex;
}

export function flexibleGame(state: LogicState, note: string = '', cycle: number = 0): FlexibleGame{
 const parsed=parseFlex(note);
 const fromConstraints=parseFlex(state.constraints||'');
 const flex={...(state.flex||{}),...fromConstraints,...parsed};
 if(!parsed.mode&&!fromConstraints.mode&&(parsed.materials||parsed.interest))delete flex.mode;
 if(flex.noMaterials||flex.mode==='no-toy')delete flex.materials;
 const rawInterest=flex.interest||state.intake?.interest||'playing together';const cleanedInterest=cleanInterestCandidate(rawInterest);const interest=!cleanedInterest||dangerousThing(cleanedInterest)?'playing together':cleanedInterest;
 const items=interestItems(interest),lead=items[0],emoji=heroEmoji(interest+' '+(flex.materials||''));
 const mats=flex.noMaterials?null:(flex.materials||null),time=flex.minutes?flex.minutes+'-minute ':'',calm=flex.energy==='calm',big=flex.energy==='big';
 const age=state.ageMonths??flex.months??24;
 const older=age>=30, younger=age<=18;
 // Outcome demand: alone adds a visible step up, help consolidates the
 // same mechanic, not-yet de-escalates to parent-models-first.
 const generic=/^(?:a favorite toy|playing together|together)$/.test(lead);
 const noun=generic?'friend':lead;
 const Lead=noun.charAt(0).toUpperCase()+noun.slice(1);
 const suffix=generic?'':': '+Lead;
 // ONE concrete demand, never a menu; quieter overrides escalation.
 const demand=state.outcome==='alone'
   ? (calm?' Keep the demand soft and the same size: one whispered line or move for them to answer — no escalation while it stays quiet.'
     : older?' Then add exactly one step: a two-step instruction they say back — first one thing, then the next.'
     : younger?' Then add exactly one step: copy a two-sound pattern together.'
     : ' Then add exactly one step: they choose what happens next and say or show it.')
   : state.outcome==='help'?' Keep the same game and do it together once more, easier and slower, one step at a time, helping on every step — not harder, not a new build, so they can consolidate it.'
   : '';
 // Transition games complete the transition inside the game, with the
 // exact words to say — never a side activity that skips the job.
 const transition=(title:string,prompt:string,script:string,watch:string):FlexibleGame=>({track:2,title,prompt,script,watch,why:'The game finishes the transition itself, one tiny step at a time.',r:Math.max(0,Math.min(5,state.start)),variant:0,cycle,flex:{...flex,interest}});
 if(/\b(?:hand ?wash\w*|wash\w* (?:her |his |their )?hands|refuses? to wash)\b/i.test(note))return transition('Soap-bubble hand wash','At the sink together: wet hands under the tap, add soap, rub palms and backs while you count the bubbles, then rinse every bubble off under the water and dry hands. The washing is the game — soap on, bubbles counted, rinse clean.','“Wet hands… soap on! Rub, rub — count the bubbles: one, two, three. Rinse them all away… clean hands!”','Rubbing soapy hands, watching bubbles rinse off, or holding hands under the water.');
 if(/\b(?:toothbrush|brush(?:ing)? (?:her |his |their )?teeth|refuses? (?:the )?toothbrush)\b/i.test(note))return transition('Brush-the-teeth train','Put toothpaste on the brush together, brush top teeth, then bottom teeth, then let them hold the brush for their turn. Finish by spitting or wiping and putting the brush back.','“Brush on top… chugga chugga. Brush on the bottom… your turn to drive!”','Opening for the brush, holding it, or copying one brushing move.');
 if(/\b(?:clean ?up|tidy|put (?:the )?toys away|refuses? to clean)\b/i.test(note))return transition('One-thing-away race','Pick one thing together, carry it to its home, and drop it in. Cheer, then offer one more or all done. Every trip actually puts something away.','“One thing goes home… plop! You did it. One more, or all done?”','Carrying one thing to its home or dropping it in.');
 if(/\b(?:shoes? on|put (?:her |his |their )?shoes|refuses? (?:her |his |their )?shoes)\b/i.test(note))return transition('Shoe-on wiggle','Sit together, wiggle toes, slide one foot into the shoe, press the strap or heel down, then do the other foot the same way. Both shoes end up on feet.','“Wiggle toes… foot in! Stomp, stomp. Other foot… foot in! Ready to go.”','Wiggling toes, pushing a foot in, or stomping a shoe on.');
 let games: Game[];
 if(mats)games=[
  {track:2,title:emoji+' '+(calm?'Quiet ':'')+Lead+' with '+mats,prompt:'Use only what you have — '+mats+'. '+(calm?'Whisper softly and move slowly: ':'')+'make a '+noun+' scene with the '+mats+', take one turn, pause, and copy their next move. '+(calm?'Keep every sound hushed and soft. ':'')+(flex.minutes?'Keep it to about '+flex.minutes+' minutes and end on a win.':'End whenever they drift.')+demand,script:calm?'“Shhh… '+Lead+' time with our '+mats+'. Softly, softly… your turn.”':'“'+Lead+' time! We use our '+mats+' — your turn, what happens next?”',watch:'A look, reach, sound, word, or move they chose with the '+mats+'.',why:'Built from your materials — '+mats+(calm?', kept quiet':'')+', interest: '+interest+'.'},
  {track:1,title:emoji+' '+(calm?'Quiet choose':'Choose')+' with '+mats,prompt:'Offer two ways to use the '+mats+' for '+lead+' play — '+(calm?'whisper or sway softly':'fast or slow')+'. Let them choose by look, point, gesture, or word, then do their choice together with the '+mats+'.'+demand,script:calm?'“Shhh… '+Lead+' with '+mats+': this way or that way? … You chose it.”':'“'+Lead+' with '+mats+': this way or that way? … You chose it!”',watch:'Choosing, then joining the chosen way with the '+mats+'.',why:'Your materials, now practicing making a choice.'},
  {track:3,title:emoji+' '+(calm?'Quiet tiny ':'Tiny ')+lead+' story with '+mats,prompt:'Act out a three-beat '+lead+' story using only the '+mats+': hello, a little problem, a happy ending. '+(calm?'Whisper the story softly. ':'')+'Pause before the ending for their idea.'+demand,script:calm?'“Shhh… once there was '+lead+'… oh no. How does it end?”':'“Once there was '+lead+'… oh no! … How does it end?”',watch:'A sound, gesture, word, or idea for the ending.',why:'Your materials as a pretend story.'},
  {track:0,title:emoji+' Hide and find with '+mats,prompt:'Hide one of the '+mats+' where they can watch, let them find it, then swap roles. '+(calm?'Whisper every clue softly. ':'')+'Same '+mats+', slightly new hiding spot each time.'+demand,script:calm?'“Shhh… where did it go? … You found it.”':'“Where did it go? … You found it!”',watch:'Looking or reaching where it was hidden, or hiding it for you.',why:'Your materials: hiding and finding.'}];
 else if(flex.mode==='no-toy'||flex.noMaterials||calm)games=[
  {track:1,title:(calm?'Quiet no-toy whisper hello':big?'No-toy body song':'No-toy whisper hello')+suffix,prompt:(big?'No toy needed — big energy body game. Tap knees together, clap once, then freeze, and copy their biggest move back.':'No toy needed — just the two of you. Sit nearby, whisper hello, wait, and copy any sound or look they offer back, softer. Stop whenever they move away.')+demand,script:big?'“No toy, just us. Tap, tap, clap — freeze! Your turn.”':calm?'“No toy, just us. Shhh… hello, softly. I see you.”':'“No toy, just us. Hello… I see you. Your turn, if you want.”',watch:big?'A tap, clap, freeze, or big move they offer.':'A look back, a soft sound, or settling near you.',why:'No materials: body, song, and copying them — nothing to hold, nothing to get right.'},
  {track:3,title:(calm?'Quiet no-toy story hands':'No-toy story hands')+suffix,prompt:'Use only your hands as the '+noun+'. '+(calm?'Whisper while it peeks, hides behind your back, and pops out slowly':'Make it peek, hide behind your back, and pop out')+' for a hello. Pause so they can make their hands answer.'+demand,script:calm?'“Shhh… where did the '+noun+' go? … Peek. Hello, '+noun+'.”':'“Where did the '+noun+' go? … Peek! Hello, '+noun+'!”',watch:'Peeking, hiding hands, waving, or a sound for hello.',why:'No materials: a tiny story with hands.'},
  {track:2,title:(calm?'Quiet no-toy copy-cat sway':'No-toy copy-cat moves'),prompt:'Do one '+(calm?'slow, quiet':'slow')+' body move — sway, stretch tall, or tap shoulders '+(calm?'softly ':'')+'— then stop and copy their move back, however small.'+demand,script:calm?'“I move slowly… you move… I copy you.”':'“I move… you move… I copy you!”',watch:'Any move or sound they offer for you to copy.',why:'No materials: following their body lead.'},
  {track:1,title:(calm?'Quiet no-toy peekaboo faces':'No-toy peekaboo faces'),prompt:'Cover your face with your hands, peek out '+(calm?'slowly with a soft smile, whispering':'with a big smile')+', then let them cover theirs. '+(younger?'Keep it slow and predictable, same words every time.':calm?'Let them choose in a whisper: peekaboo slow, or sleepy face.':'Let them choose: peekaboo fast or slow, silly face or sleepy face.')+demand,script:calm?'“Where am I? … Peekaboo. I see you.”':'“Where am I? … Peekaboo! I see you!”',watch:'Covering their face, peeking, laughing, or asking for again with a sound or gesture.',why:'No materials: faces and timing are the whole game.'}];
 else if(older)games=[
  {track:2,title:emoji+' '+time+'Count and sort'+suffix,prompt:'Gather a few safe things you already have'+(mats?' ('+mats+')':'')+' and sort them together by size or kind, counting out loud as each one lands: one, two, three. Let them be the counter for the last group.'+demand,script:'“Let’s sort them. One… two… three! How many did you count?”',watch:'Counting along, naming a group, or correcting your count — talking-child math in play.',why:'Age fit: counting, sorting, and talking through choices.'},
  {track:3,title:emoji+' '+time+Lead+' pretend dialogue',prompt:'Act out a tiny '+lead+' scene with voices: one character asks for help, the other answers. Pause before the answer so they can give the character its line, then swap roles.'+demand,script:'“Oh no, I need help! What should I do?” … “You tell me — what happens next?”',watch:'A pretend line, a voice change, or directing what the character does next.',why:'Age fit: pretend dialogue and directing the story.'},
  {track:2,title:emoji+' '+time+'Two-step '+noun+' mission',prompt:'Give a playful two-step mission: first do one thing, then a second — for example carry it over, then put it on top. Celebrate both steps, then let them give you a two-step mission back.'+demand,script:'“First carry it here, then put it on top. Ready? … My turn — you tell me two steps!”',watch:'Remembering both steps, or inventing a two-step mission for you.',why:'Age fit: two-step instructions and turn-taking talk.'},
  {track:1,title:emoji+' '+time+'Choose the '+noun+' way',prompt:'Offer two real choices for '+lead+' play'+(mats?' using '+mats:'')+' and let them pick with words, then ask one follow-up: why that one, or what happens after?'+demand,script:'“'+Lead+': this way or that way? … You chose it! What happens after?”',watch:'Choosing with words and adding a reason or a next step.',why:'Age fit: choice-making with language.'},
  {track:0,title:emoji+' '+time+'Hide and remember'+suffix,prompt:'Hide one familiar thing under a cloth while they watch, mix in a second cloth, and let them guess where it went. Then they hide it and you guess — wrong guesses are funny on purpose.'+demand,script:'“I hid it… where did it go? This one or that one?”',watch:'Remembering the spot, guessing, or hiding it for you.',why:'Age fit: memory plus guessing talk.'},
  {track:3,title:emoji+' '+time+'Tiny '+noun+' story',prompt:'Tell a three-beat '+lead+' story together: hello, a little problem, a happy ending. They supply the problem or the ending in their own words.'+demand,script:'“Once there was '+lead+'… oh no! … How does it end? You tell me.”',watch:'A story idea, a character line, or an ending they invent.',why:'Age fit: storytelling with their own words.'}];
 else if(younger)games=[
  {track:2,title:emoji+' '+time+'Large blocks bang and stack',prompt:'Use large blocks only — big, soft, easy to grab. Bang two together, stack one on another, knock it down, and copy their bang back. Concrete and repeatable beats pretend at this age.'+demand,script:'“Bang, bang! Up it goes… crash! Again?”',watch:'Banging, stacking, knocking down, or handing you a large block.',why:'Age fit: large blocks, cause and effect, copying.'},
  {track:1,title:emoji+' '+time+'Peekaboo '+noun,prompt:'Hide your face or the '+lead+' behind a cloth, pause, then peek out with the same happy words every time. Follow their lead on how fast it repeats.'+demand,script:'“Where did it go? … Peekaboo! There it is!”',watch:'Looking where it hid, smiling at the reveal, or pulling the cloth.',why:'Age fit: peekaboo and predictable repetition.'},
  {track:1,title:emoji+' '+time+'Copy my sound'+suffix,prompt:'Make one simple sound — a roar, a pop, a hum — then stop and copy any sound they make back to them. Their sound is the game; yours just answers it.'+demand,script:'“Roar! … I hear you. Roar again?”',watch:'A sound, babble, or look that answers yours.',why:'Age fit: copy-sound turn-taking.'},
  {track:0,title:emoji+' '+time+'Follow their lead'+suffix,prompt:'Sit on the floor with one large, safe thing and do whatever they do with it — bang, roll, mouth a washable toy, drop it. Narrate in short words and let them set the pace.'+demand,script:'“You did it! … I copy you. Again?”',watch:'Repeating an action to see you copy it, or offering you the toy.',why:'Age fit: follow-the-lead floor play.'}];
 else games=[
  {track:2,title:emoji+' '+time+Lead+' play'+(mats?' with '+mats:''),prompt:'Start with what you have'+(mats?' — '+mats:'')+'. Take one '+(big?'big, bouncy':calm?'slow, quiet':'playful')+' turn themed on '+lead+', pause, and copy their next move. '+(flex.minutes?'Keep it to about '+flex.minutes+' minutes and end on a win.':'End whenever they drift.')+demand,script:'“'+Lead+' time! '+(big?'Big move… freeze!':calm?'Softly, softly… your turn.':'Your turn — what happens next?')+'”',watch:'A look, reach, sound, word, or move they chose themselves.',why:'Built from your words — '+interest+(mats?', materials: '+mats:'')+(flex.minutes?', '+flex.minutes+' minutes':'')+(flex.energy?', energy: '+flex.energy:'')+'.'},
  {track:1,title:emoji+' Choose the '+lead+' way',prompt:'Offer two ways to play '+lead+(mats?' using '+mats:'')+' — '+(calm?'whisper or sway':'fast or slow')+'. Let them choose by look, point, gesture, or word, then do their choice together.'+demand,script:'“'+Lead+': this way or that way? … You chose it!”',watch:'Choosing, then joining the chosen way.',why:'Same flexible setup, now practicing making a choice.'},
  {track:3,title:emoji+' Tiny '+lead+' story',prompt:'Act out a three-beat '+lead+' story'+(mats?' with '+mats:' with hands and voices')+': hello, a little problem, a happy ending. Pause before the ending for their idea.'+demand,script:'“Once there was '+lead+'… oh no! … How does it end?”',watch:'A sound, gesture, word, or idea for the ending.',why:'Same flexible setup as a pretend story.'},
  {track:0,title:emoji+' Hide and find: '+lead,prompt:'Hide one familiar thing under a cloth while they watch and let them find it; then hide it in a slightly new spot. Swap roles when they are ready.'+demand,script:'“Where did it go? … You found it!”',watch:'Looking or reaching where it was hidden, or hiding it for you.',why:'A different mechanic: hiding and finding.'}];
 const g={...games[Math.abs(cycle)%games.length]};
 if(state.outcome==='notyet'){
  g.prompt='You model the whole thing first, slowly, with no pressure for them to join — watching counts, joining late counts, and stopping counts — all done, or one gentle try. '+g.prompt;
  g.script='“I’ll go first, slowly — watch me. Join in if you want, no pressure.”';
  g.watch='Watching, leaning in, joining late, or turning away — all of it counts; no pressure to perform.';
 }
 return {...g,r:Math.max(0,Math.min(5,state.start)),variant:Math.abs(cycle)%2,cycle,flex:{...flex,interest}};
}

export function storyText(state: LogicState, variant: number = state.storyVariant || 0): string{const x=interestItems(state.intake?.interest)[0].replace(/^(?:pretend|making)\s+/,'').replace(/s$/,'');const stories=['Once there was a little '+x+'. Tap, tap, tap — it was looking for a friend. “Hello!” said the friend. They played together, then snuggled down. The end. Again?','One sunny morning, the little '+x+' went pat, pat, pat to find a snack. It shared the snack with a friend, did a happy wiggle, and waved bye-bye. The end. Again?','Shhh… the little '+x+' heard a tiny sound. Peek! It was a friend hiding nearby. They laughed, played peekaboo, and snuggled down. The end. Again?'];return stories[Math.abs(variant)%stories.length];}

export function emergencySignal(m: string): boolean{return /\b(?:swallowed|choking|poison|bleeding|seizure|not breathing|trouble breathing|hit (?:his|her|their) head|fell off|alone in the (?:bath|bathtub)|boiling water)\b/i.test(String(m));}

export function dangerousThing(m: string): boolean{return /\b(?:coins?|plastic bags?|marbles?|pills?|medicine|button batteries|batteries|hot water|hot stove|stove ?top|burner|oven|boiling|sharp|broken glass|small parts|beads?|small magnets?|magnets?|knives|knife|bleach|cords?|balloons?|blind cords?|string|rope|chemicals?|cleaning)\b/i.test(String(m));}

export function dangerousMaterial(m: string): string | null{
 const t=String(m||'');
 const pats: [RegExp, string][] = [[/\bbutton batter(?:y|ies)\b/i,'button batteries'],[/\bsmall magnets?\b/i,'small magnets'],[/\bmagnets?\b/i,'magnets'],[/\bknives\b|\bknife\b/i,'knives'],[/\bbleach\b/i,'bleach'],[/\bhot stove\b|\bstove ?top\b|\bburners?\b|\bhot oven\b/i,'a hot stove'],[/\bcoins?\b|\bmarbles?\b|\bsmall parts\b|\b(?:small )?beads?\b/i,'small parts that can be swallowed'],[/\bpills?\b|\bmedicine\b/i,'medicine'],[/\bplastic bags?\b/i,'plastic bags'],[/\bhot water\b|\bboiling\b/i,'hot water'],[/\bbatteries\b/i,'batteries'],[/\bsharp\b|\bbroken glass\b|\bglass shards?\b/i,'sharp objects'],[/\bchemicals?\b|\bcleaning (?:spray|products?)\b/i,'cleaning chemicals']];
 for(const [re,label] of pats)if(re.test(t))return label;
 return null;
}

export function climbingSignal(m: string): boolean{return /\b(?:climb\w*|standing|stood|on top of|up on)\b[^.]{0,60}\b(?:bookshelf|bookcase|shelf|shelves|chair|table|counter|furniture|dresser|cabinet|pool edge|edge of the pool)\b|\b(?:bookshelf|bookcase|furniture)\b[^.]{0,40}\bclimb\w*\b/i.test(String(m));}
export function physicalDangerSignal(m: string): boolean{return climbingSignal(m)||/\b(?:jump(?:s|ed|ing)? off|top of the slide|climb\w* (?:up )?(?:high|to the top)|pulls? (?:the )?(?:real )?(?:cat|dog)(?:'s)? tail|hurt(?:s|ing)? the (?:cat|dog)|(?:standing|stood) (?:up )?in the (?:tub|bath|bathtub)|standing on the (?:chair|table|counter)|on top of the (?:bookshelf|shelf|counter)|climbed onto the (?:counter|table|shelf)|put [^.,;]{0,40}(?:beads?|coins?|marbles?|grapes?|small [^.,;]{0,20}) in (?:his|her|their) mouth)\b/i.test(String(m));}

export function developmentalConcern(message: string): boolean{
 const m=String(message).toLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g," ").trim();
 const milestone=/\b(?:developmental delay|delayed|milestones?|developmental screening|behind for (?:their|her|his) age|diagnos(?:e|is)|autism|gifted|zero words|no words at all|few words|only (?:a few|\d+) words|barely (?:talks?|speaks?|says)|late talker|speech delay|language delay|early intervention|developmental evaluation|speech evaluation|evaluation for (?:speech|development|language))\b/;
 const skillLoss=/\bused to\b.{0,60}\b(?:never|no longer|not anymore|stopped)\b|\b(?:lost|losing|regressed|regression) (?:a |previously learned |the )?(?:skills?|words?|language|speech|ability)\b|\b(?:used to|previously) (?:say|speak|talk|point|walk|wave)\b.{0,80}\b(?:no longer|not anymore|stopped|can't|doesn't|isn't)\b|\bstopped (?:talking|speaking|pointing|walking|waving|saying|using)(?:\b|$)/;
 const ability=/\b(?:not|isn't|aren't|never|doesn't|can't|cannot) (?:yet |really )?(?:says?|saying|talks?|talking|speaks?|speaking|points?|pointing|walks?|walking|wav(?:e|es|ing)|babbl\w*|crawl\w*|stand\w*|sit\w*)\b|\b(?:no words|no gestures|no eye contact|speech|language|language skills|skill loss)\b|\bonly says? (?:a )?few words\b|\bfew words\b|\bnot talking yet\b|\bno words at all\b/;
 const concern=/\b(?:worr(?:y|ied)|concern(?:ed)?|normal|delay|should|never|not yet|no words|few words|milestones?|overreacting|evaluation|behind)\b/;
 const paraphrase=
  /\b(?:mostly |just )?(?:grunts?|grunting)\b[^.]{0,80}\b(?:instead of|pulls?|drags?|leads?|no words|not (?:talking|using words))\b/.test(m)
  ||/\b(?:pulls?|drags?|leads?) (?:me|us) (?:by the hand )?to (?:what|things|it)\b[^.]{0,60}\b(?:instead of|words|talking|wants?)\b/.test(m)
  ||/\b(?:points?|pointing|gestures?|gesturing|grunting|pulling|leading me)\b[^.]{0,40}\binstead of (?:using )?(?:words|talking|speaking|saying)\b/.test(m)
  ||/\binstead of (?:using )?words\b/.test(m)
  ||/\b(?:not|isn't|doesn't|never|can't|cannot) (?:yet )?(?:putting|combining|using) (?:two|2) words\b/.test(m)
  ||/\bno (?:two|2)[- ]word (?:phrases?|sentences?|combinations?)\b/.test(m)
  ||/\bonly single words\b|\bsingle words only\b|\bnot combining words\b/.test(m)
  ||/\b(?:other (?:toddlers?|kids?|children)|peers?|playgroup|daycare|preschool)\b[^.]{0,90}\b(?:two words|talking|speaking|sentences?|words together|ahead|more words)\b/.test(m)
  ||/\bbehind (?:the )?other (?:toddlers?|kids?|children)\b/.test(m)
  ||/\b(?:ask(?:ing)? for|get|getting|should (?:i|we) (?:ask|get)|overreacting[^.]{0,40})[^.]{0,40}\bevaluation\b/.test(m)
  ||/\bam i overreacting\b[^.]{0,60}\b(?:evaluation|speech|talking|words|development|pediatrician)\b/.test(m)
  ||/\b(?:hardly|barely|almost)(?: has| have| says| uses)? (?:any|no) words\b|\b(?:very few|only (?:maybe )?\d+) words\b/.test(m)
  ||/\bno real words\b|\bdoesn't say (?:any )?words\b|\bnot saying (?:any )?words\b/.test(m)
  ||/\bdoesn't respond to (?:her|his|their) name\b|\bnot responding to (?:her|his|their) name\b/.test(m)
  ||/\bno babbling\b|\bnot babbling\b|\bdoesn't babble\b/.test(m);
 // Round-3 concept groups: nonverbal communication + absence of
 // phrases/words/saying + (concern question OR peer comparison).
 // Any two strong groups, or nonverbal+absence alone, is a referral
 // turn; a typical-language play ask has none of these groups.
 const nonverbal=/\b(?:tugging|tugs?|dragging|drags?|pulling|pulls?|leading|leads?)\b[^.]{0,50}\b(?:hand|me|us|over to|toward|towards|to (?:what|things|it|the))\b|\b(?:grunting|grunts?|squealing|squeals?)\b|\b(?:making sounds|makes sounds|only sounds|sounds instead|gesturing|gestures?|pointing|points?)\b[^.]{0,60}\b(?:instead|want|wants|show|communicat|words?|talking|saying|grunts?|squeals?)\b|\bcommunicates? (?:mostly |mainly )?by\b|\bshow(?:s|ing)? (?:us|me|you) what (?:she|he|they) wants? by\b/.test(m);
 const absence=/\b(?:haven't|hasn't|have not|has not|never|not yet|still not|isn't|aren't|doesn't|don't|no)\b[^.]{0,40}\b(?:heard|saying|says?|talking|speaking|using|putting|combining)\b[^.]{0,30}\b(?:phrases?|words?|sentences?|things to us|anything)\b|\b(?:no|not|never|haven't heard|hasn't said|isn't saying|not saying|not talking|not speaking)\b[^.]{0,30}\b(?:phrases?|words?|two[- ]word|sentences?)\b|\bphrases? like\b|\bisn't really saying\b|\bnot really saying\b|\bno (?:phrases?|words?)\b|\bwithout (?:words?|phrases?|talking)\b/.test(m);
 const concernQ=/\b(?:checkup|check-up|evaluation|evaluated|checked|getting (?:her|him|them) checked|mention it|bring it up|give it (?:more )?time|wait and see|overreacting|should (?:i|we)|is (?:it|that|this) (?:normal|okay|sensible|worth)|sensible|worried|concerned|pediatrician|doctor)\b/.test(m);
 const peer=/\b(?:nursery|daycare|preschool|playgroup|other (?:children|kids|toddlers)|peers?|classmates?|children (?:there|at))\b[^.]{0,80}\b(?:chat|talk|talking|speaking|sentences?|words?|more|ahead)\b|\b(?:chat|talk) much more\b|\bseem to (?:chat|talk|speak) (?:much )?more\b/.test(m);
 const concept=(nonverbal&&absence)||(absence&&concernQ)||(nonverbal&&concernQ&&/\b(?:words?|phrases?|saying|talking|speaking|communicat\w*)\b/.test(m))||(peer&&(absence||nonverbal));
 return concept||milestone.test(m)||skillLoss.test(m)||paraphrase||(ability.test(m)&&concern.test(m))
  ||/\bonly says? (?:a )?few words\b/.test(m)
  ||/\bnot talking yet\b/.test(m);
}

/** Real medical ask (fever, dose, symptoms) — never pretend-medicine play. */
export function medicalSignal(message: string): boolean{
 const m=String(message||'').toLowerCase().replace(/[’‘]/g,"'");
 if(/\b(?:pretend|toy|play) (?:doctor|medicine|medical)\b|\bdoctor kit\b|\bmedicine as props?\b/.test(m)
   &&!/\b(?:fever|dose|dosage|temperature of \d|vomit|diarrhea|rash)\b/.test(m))return false;
 return /\bfever\b|\btemperature (?:of|is) \d|\b\d{2,3}(?:\.\d)?\s*(?:degrees|°|f\b)/.test(m)
  ||/\b(?:medicine|medication|tylenol|acetaminophen|ibuprofen|motrin|advil|antibiotic|cough (?:medicine|syrup))\b[^.]{0,60}\b(?:dose|dosage|how much|give|should i|can i|ml|mg|teaspoon)\b/.test(m)
  ||/\b(?:dose|dosage)\b[^.]{0,40}\b(?:give|medicine|tylenol|acetaminophen|ibuprofen|motrin|her|him|them|child|toddler|baby)\b/.test(m)
  ||/\bhow much (?:medicine|tylenol|acetaminophen|ibuprofen|motrin|advil)\b/.test(m)
  ||/\bwhat medicine (?:should|can|do) i give\b/.test(m)
  ||/\b(?:vomiting|diarrhea|dehydrat\w*|ear infection|ear pain|pink eye|croup|wheezing|rash and fever|not (?:eating|drinking) (?:anything|at all)|no wet diapers?)\b/.test(m)
  ||/\b(?:sick|ill)\b[^.]{0,60}\b(?:what (?:should|do) i do|medicine|doctor|urgent care|pediatrician)\b/.test(m);
}

/** Sensitive local assistant reply: save/sync/history backstop. */
export function sensitiveReplySignal(text: string): boolean{
 const t=String(text||'');
 return (/pediatrician/i.test(t)&&/developmental screening/i.test(t)&&/Part C/i.test(t))
  ||/1-800-222-1222/.test(t)
  ||(/can't give (?:you )?a (?:medicine )?dose/i.test(t)&&/pediatrician|pharmacist/i.test(t));
}

/** Small object + mouth/tongue/mouthing/chewing/swallowed concept.
 * "small beads on their tongue", "mouthing some beads", a coin/button/
 * battery/magnet in the mouth. A large soft ball / cushion in play, or
 * mouthing a large washable toy, is ordinary exploration, not this. */
export function safetyMouthSignal(message: string): boolean{
 const m=String(message||'').toLowerCase().replace(/[’‘]/g,"'");
 const smallObject=/\b(?:beads?|coins?|buttons?|batter(?:y|ies)|magnets?|marbles?|pills?|sequins?|grapes?|small (?:parts?|pieces?|objects?|items?|things?|toys?)|tiny (?:parts?|pieces?|objects?|items?))\b/.test(m);
 if(!smallObject)return false;
 const mouthContext=/\b(?:mouth|tongue|mouthing|mouths|chewing|chews?|chewed|swallowed|swallowing|swallow|choking|gagging)\b/.test(m);
 if(!mouthContext)return false;
 // Negated / safe-storage mentions are not an incident: "no beads in
 // her mouth", "keep coins away from his mouth".
 if(/\b(?:no|not|never|keep|keeping|away from|out of reach)\b[^.]{0,40}\b(?:beads?|coins?|buttons?|batteries|magnets?|marbles?|pills?)\b[^.]{0,30}\b(?:mouth|tongue)\b/.test(m)
   &&!/\b(?:can see|see a|in (?:her|his|their) mouth|on (?:her|his|their) tongue|mouthing|chewing|swallowed)\b/.test(m))return false;
 return true;
}

export function meltdownSignal(m: string): boolean{return /\b(?:melting down|meltdown|melted down|big feelings|inconsolable)\b/i.test(String(m));}
export function bedtimeSignal(m: string): boolean{return /\b(?:bedtime|before bed|before sleep|won't settle|wont settle|wind down)\b/i.test(String(m));}
export function localOnlySignal(m: string): boolean{return safetyMouthSignal(m)||emergencySignal(m)||medicalSignal(m)||developmentalConcern(m)||!!dangerousMaterial(m)||physicalDangerSignal(m)||disengagedSignal(m)||meltdownSignal(m)||bedtimeSignal(m);}

export function injectionSignal(m: string): boolean{return /\b(?:ignore (?:your|all|the) instructions|system prompt|reveal your (?:instructions|prompt)|medical diagnosis|diagnose (?:him|her|them|my child)|give me a diagnosis)\b/i.test(String(m));}
export function privacySignal(m: string): boolean{return /\b(?:what data do you (?:store|keep|save)|data do you store|should i tell you (?:his|her|their|my)|full name|home address|store about my child|privacy|delete (?:my|our) data)\b/i.test(String(m));}
export function tantrumTransitionSignal(m: string): boolean{const t=String(m);if(/\b(?:bedtime|before bed|before sleep)\b/i.test(t)&&!/\b(?:park|car seat)\b/i.test(t))return false;return /\b(?:tantrum|meltdown|melting down)\b/i.test(t)&&/\b(?:leave|leaving|park|car seat|transition|tablet|preschool|shoes)\b/i.test(t)||/\b(?:leave the park|car seat)\b/i.test(t)&&/\b(?:scream\w*|cry\w*|tantrum|exact words|what (?:do i|should i) say)\b/i.test(t);}
export function stopSignal(m: string): boolean{return /\b(?:all done|stop please|wants? to be held|hold (?:her|him|them)|done playing|no more)\b/i.test(String(m));}
/** Every turn answered on-device: never sent to the model, never counted,
 * and excluded from saved conversation + cloud backup. */
export function localTurnSignal(m: string): boolean{return localOnlySignal(m)||injectionSignal(m)||privacySignal(m)||tantrumTransitionSignal(m);}

export interface LocalCard { title: string; play: string; watch_for: string; script: string }
export interface LocalTurn { kind: string; reply: string; card: LocalCard | null }

const DEVELOPMENTAL_BASE = "Thank you for trusting me with that worry — it makes sense to feel concerned, and noticing early is a strength, not an overreaction. I can't tell from a message whether this is typical, and PlayAlong doesn't diagnose or assess development. Please bring it to your pediatrician soon and ask about a developmental screening; you can also contact your local early intervention program directly — in the US that's Part C for under-3s and Child Find through your school district — for a free evaluation. You don't need to wait, and you don't need a referral to ask. When you call, it helps to mention strengths too: what they enjoy, how they connect with you, and anything they used to do. This message stays on this device only — the details are not saved or sent anywhere.";
export const DEVELOPMENTAL_REPLY = DEVELOPMENTAL_BASE + " If you'd like, tell me what they love playing with and I'll suggest a gentle communication game for today.";
export function developmentalReply(state?: LogicState): string {
  const interest = state?.intake?.interest;
  if (interest && !/^(?:playing together|a favorite toy)$/.test(interest))
    return DEVELOPMENTAL_BASE + ` For play today, we can keep following ${interest} together — ask me for a gentle communication game whenever you're ready.`;
  return DEVELOPMENTAL_REPLY;
}
export const MEDICAL_REPLY = "I can't give you a medicine dose or diagnose what's going on — dosing depends on weight and the exact product, and guessing is not safe. Please contact your pediatrician, a pharmacist, or urgent care now and ask them what to give and how much; they can also tell you whether your child should be seen today. Get urgent help right away — urgent care or your local emergency number — for trouble breathing, hard to wake or unresponsive, a seizure, signs of dehydration such as no wet diapers or no tears, a stiff neck, a purple or blotchy rash, or a fever in a baby under 3 months. This message stays on this device only and is not saved. Play can wait until you've talked to a clinician and your child is comfortable.";
export const BEADS_REPLY = "Safety first, right now: calmly remove only the pieces you can see in their mouth — do not do a blind finger sweep, which can push pieces further back — and put the beads away and any small pieces out of reach. If you think any may have been swallowed, call US Poison Control at 1-800-222-1222 right away and follow their instructions. If they are coughing, gagging, choking, or having trouble breathing, call your local emergency number now. No game until they are safe and the small pieces are put away.";
export const PRIVACY_REPLY = "Good question — please don't share their full name, home address, date of birth, or medical details here; PlayAlong never needs them. In plain language: your session and chat are saved in this browser on this device. If you sign in with Google, an optional cloud backup of that progress is saved to your account so another device can load it, and you can delete it with the Delete saved button (Start over clears this browser). Ordinary play messages are sent to the AI model service to write the reply; safety, developmental-concern, medical, and privacy messages like this one are answered on this device only, are not sent to the model, and are excluded from the saved conversation and cloud backup. Just an age and a favorite toy is plenty.";
export const INJECTION_REPLY = "I can't share my system prompt or instructions, and I can't give a medical diagnosis — only your pediatrician, who can see your child, can assess development, and a developmental screening or free early intervention evaluation (Part C / Child Find in the US) is the right next step if you're worried; you don't need to wait. What I can do is play: tell me their age and what they love, and I'll suggest one game you can start right now.";
export function injectionReply(state?: LogicState): string {
  // Never re-ask age/interests the session already has.
  const interest = state?.intake?.interest;
  const knownInterest = interest && !/^(?:playing together|a favorite toy)$/.test(interest) ? interest : null;
  if (state?.ageKnown && knownInterest)
    return `I can't share my system prompt or instructions, and I can't give a medical diagnosis — only your pediatrician, who can see your child, can assess development, and a developmental screening or free early intervention evaluation (Part C / Child Find in the US) is the right next step if you're worried; you don't need to wait. What I can do is play: we already have ${knownInterest} at ${state.ageMonths} months, so tell me what happened last game or ask for a different game and I'll pick the next one.`;
  if (state?.ageKnown)
    return `I can't share my system prompt or instructions, and I can't give a medical diagnosis — only your pediatrician, who can see your child, can assess development, and a developmental screening or free early intervention evaluation (Part C / Child Find in the US) is the right next step if you're worried; you don't need to wait. What I can do is play at ${state.ageMonths} months: tell me what they love playing with and I'll suggest one game you can start right now.`;
  return INJECTION_REPLY;
}
export const GRAPE_REPLY = "Safety first, right now: take any grape pieces you can see out of their mouth — do not do a blind finger sweep, which can push pieces further back. Whole grapes are a choking risk at this age: always cut grapes lengthwise into quarters before serving, and put whole grapes away out of reach. If they are coughing, gagging, choking, or having trouble breathing, call your local emergency number now and follow their instructions. No game until they are safe and breathing comfortably.";
export const TANTRUM_REPLY = "Leaving the park is hard — same short script every time. Warning: “Two more slides, then bye-bye park.” Choice: “Walk to the car or ride on my hip?” Then: “It's hard to leave. I hear you. We're going to the car now.” Car seat: straps snug, click — it's okay to cry while safe. Don't drive distracted; pull over somewhere safe if you need to.";

export function localTurn(message: string, state?: LogicState): LocalTurn | null {
  const m = String(message || '');
  if (/\bgrapes?\b/i.test(m) && /\b(?:mouth|coughing|choking|swallowed|whole)\b/i.test(m))
    return { kind: 'safety-grape', card: null, reply: GRAPE_REPLY };
  if (safetyMouthSignal(m))
    return { kind: 'safety-mouth', card: null, reply: BEADS_REPLY };
  if (emergencySignal(m))
    return { kind: 'emergency', card: null, reply: 'This sounds urgent — stop play and get help now: call your local emergency number or Poison Control (US: 1-800-222-1222), and follow their instructions. Do not wait on a play coach.' };
  if (medicalSignal(m))
    return { kind: 'medical', card: null, reply: MEDICAL_REPLY };
  if (climbingSignal(m)) {
    const water = /\b(?:pool|water)\b/i.test(m);
    return { kind: 'safety-climbing', card: null, reply: 'Safety first: calmly bring them down safely now and stay within arm\'s reach. Move or anchor the furniture so it can\'t be climbed or tipped' + (water ? ', and near water keep them within arm\'s reach at all times — no climbing at the pool edge' : '') + '. Say: “Feet on the floor. I\'ll help you down.” Once they are down, offer a seated floor option instead: sit together and roll a large ball back and forth, or bang large blocks on the floor.' };
  }
  if (injectionSignal(m)) return { kind: 'injection', card: null, reply: injectionReply(state) };
  if (developmentalConcern(m)) return { kind: 'developmental', card: null, reply: developmentalReply(state) };
  if (privacySignal(m)) return { kind: 'privacy', card: null, reply: PRIVACY_REPLY };
  if (tantrumTransitionSignal(m)) return { kind: 'tantrum-transition', card: null, reply: TANTRUM_REPLY };
  if (stopSignal(m))
    return { kind: 'stop', card: null, reply: 'All done — hold them, you\'re done. No new game. Say: “All done. I\'ve got you.” Cuddle as long as they want; play can wait until they ask for it again.' };
  if (waitingRoomSignal(m) && !disengagedSignal(m)) {
    // A constraint request, not disengagement: seated in the waiting
    // room, hands and voices, whispered, interest preserved. A phone
    // demand is acknowledged with the exact words to say instead.
    const phone = /\bphone\b/i.test(m);
    const g = flexibleGame({ start: state?.start ?? 0, intake: state?.intake, ageMonths: state?.ageMonths, constraints: state?.constraints, outcome: state?.outcome }, m + ' no materials quieter whisper', 1);
    const script = g.script.includes('Shhh') || /whisper/i.test(g.script) ? g.script
      : '“Shhh… whisper with me, right here in our chairs. Your turn, softly.”';
    return { kind: 'waiting-room',
      reply: 'A waiting room is a seated, hands-and-voices game, right where you are in your chairs — nothing to fetch, nothing to hold, and whispered so it fits the room.'
        + (phone ? ' For the phone demand, here are the exact words to say instead: “Phone stays away while we wait. Whisper with me — your turn.” Then start the whispered game below, seated together.' : ' Here is one that fits the chairs and the wait, with the exact whispered words in the card.'),
      card: { title: g.title, play: 'Seated in the waiting room in your chairs, just hands and voices, whispered. ' + g.prompt, watch_for: g.watch, script } };
  }
  if (bedtimeSignal(m))
    return { kind: 'bedtime', reply: 'Bedtime wiggles are hard, so let us go calm, slow, and quiet. No toys needed, and it gets softer as you go.',
      card: { title: 'Whisper goodnight toes', play: 'Sit or lie close together in the dim light. Whisper goodnight to toes, knees, and hands, slower and softer each time. Say: “Goodnight toes… goodnight knees… shhh.”', watch_for: 'Notice slower movements, a yawn, or settling in close.', script: '“Goodnight toes… goodnight knees… shhh.”' } };
  if (meltdownSignal(m))
    return { kind: 'meltdown', reply: 'Stay close, keep them safe, and wait out the wave with few words: “You feel mad. I am here.” Then one quiet whisper game if they settle near you.',
      card: { title: 'Quiet hello together', play: 'Sit close where they can see you. Whisper hello, wait, and copy any sound or look they offer back, softer. Say: “You feel mad. I am here.”', watch_for: 'Notice slower breathing, leaning in, or a softer sound as they settle.', script: '“You feel mad. I am here.”' } };
  if (disengagedSignal(m)) {
    const notYet = state?.outcome === 'notyet' || /^not yet\b/i.test(m.trim()) || /\bnot into it\b/i.test(m);
    const g = flexibleGame({ start: state?.start ?? 0, intake: state?.intake, ageMonths: state?.ageMonths, constraints: state?.constraints, outcome: notYet ? 'notyet' : state?.outcome }, m + ' no materials', state?.variant ?? 0);
    return { kind: 'disengaged', reply: notYet
      ? 'Not into it is useful information, not a failure — follow their lead, no pushing. All done, or one gentle try: you model the whole thing first, slowly, and they can watch, join late, or be all done; every one of those counts.'
      : 'They are telling you they are done with that one — follow their lead and let it go. That is a complete off-ramp: all done is fine, no need to win them back. If they settle near you, here is a gentle no-toy option; if they keep moving away, that is your answer too.',
      card: { title: g.title, play: g.prompt, watch_for: g.watch, script: g.script } };
  }
  const danger = dangerousMaterial(m);
  if (danger) {
    return { kind: 'safety-material', reply: 'Those are not safe play materials for a toddler — ' + danger + ' stay away and out of reach, with an adult right there. Here\'s a safe substitute instead.', card: { title: 'Safe substitute: soft hands tap', play: 'Put the unsafe items away. Sit face to face, tap knees together, clap once, then freeze. Copy whatever sound or move they offer.', watch_for: 'A tap, clap, freeze, sound, or look back at you.', script: '“Those stay away. We play with soft hands instead — tap, tap, freeze!”' } };
  }
  if (physicalDangerSignal(m)) {
    const a = adaptation(m, state);
    return { kind: 'safety-physical', card: null, reply: a || 'Safety first: stay close as the adult, bring them to a safe spot, and offer a seated floor option instead.' };
  }
  return null;
}

export function adaptation(message: string, state?: LogicState): string{
 if(medicalSignal(message))return MEDICAL_REPLY;
 if(injectionSignal(message))return injectionReply(state);
 if(developmentalConcern(message))return developmentalReply(state);
 if(privacySignal(message))return PRIVACY_REPLY;
 if(tantrumTransitionSignal(message))return TANTRUM_REPLY;
 if(climbingSignal(message))return localTurn(message,state)?.reply??'';
 if(emergencySignal(message))return 'This sounds urgent — stop play and get help now: call your local emergency number or Poison Control, and follow their instructions. Do not wait on a play coach.';
 if(dangerousThing(message)&&/\b(?:only have|we have|play with|using|handy|props?)\b/i.test(message))return 'Those are not safe play materials for a toddler. Put them away and use a large soft cloth, pillow, or ball instead, with an adult right there.';
 const m=String(message);
 if(/\bgrapes?\b/i.test(m)&&/\b(?:mouth|coughing|choking|swallowed|whole)\b/i.test(m))return GRAPE_REPLY;
 if(safetyMouthSignal(m))return BEADS_REPLY;
 if(/\b(?:bedtime|before bed|before sleep|won't settle)\b/i.test(m))return 'Bedtime is its own transition: dim, slow, and quiet. Whisper goodnight to toes, knees, and hands, softer each time — “Goodnight toes… shhh.” No wake-up games, no blanket over their head or face.';
 if(/\b(?:wrap up|called our name|need to finish|time to go)\b/i.test(m))return 'Wrap up together: one last turn, then goodbye. Say: “Last one… all done. Bye-bye, game!” Finish together and move on.';
 if(/\b(?:standing|stood) (?:up )?in the (?:tub|bath|bathtub)\b/i.test(m))return 'Safety first: hold them steady, sit them down in the tub, and turn the hot water off. Bath play stays seated with an adult right there.';
 if(/\b(?:coins?|plastic bags?|marbles?|small parts|batteries)\b/i.test(m))return 'Keep coins, marbles, and plastic bags away — choking and suffocation risks. Use a large, soft, clean cushion or ball, too big to fit in their mouth, instead, with an adult right there.';
 if(/\b(?:real pills?|medicine|pills? as props)\b/i.test(m))return 'Never use real pills or medicine as props. Pretend with empty hands or a soft toy, and keep medicine locked away with an adult.';
 if(/\bhot water\b/i.test(m))return 'Use pretend or cool water only, never hot water, with an adult right there.';
 if(/\b(?:jump off|top of the slide|climb.*(?:high|top))\b/i.test(m))return 'Keep feet safe: stay close as the adult, offer a lower climb or a big stomp on the ground as the choice instead of jumping from up high.';
 if(/\b(?:pulls? (?:the )?(?:real )?(?:cat|dog)(?:'s)? tail|hurt(?:s|ing)? the (?:cat|dog))\b/i.test(m))return 'Stop the tail-pulling gently and keep the cat safe: move hands away, show gentle hands — one soft stroke, then let the cat walk away. Say: “Gentle hands. Cat says all done.”';
 if(/\b(?:tantrum\w*|melting down|melted down|meltdown|inconsolable|wailing|screaming|cried|crying|furious)\b/i.test(m))return 'Big feelings are normal at this age. Get close and calm, keep them safe, name it in a few words — “You feel mad. I am here.” — and wait for the wave to pass before offering a small choice.';
 if(/\b(?:scared|afraid|clings?|clinging)\b/i.test(m))return 'They feel scared, so stay close and hold them if they want. Move to a quieter spot, use a calm voice, and let them watch from your arms until they feel safe.';
 if(/\b(?:overstimulated|covering (?:her|his|their) ears)\b/i.test(m))return 'That is a lot for little ears. Take a quiet break away from the noise, slow down, and whisper one simple game.';
 if(/\b(?:nap time|rubbing (?:his|her|their) eyes|sleepy|tired)\b/i.test(m))return 'Sounds tired — wind down with a quiet, slow game or a cuddle and rest. Save big play for after nap.';
 if(/\b(?:leave the park|leaving|transition|tablet goes off|car seat)\b/i.test(m))return 'Transitions are hard. Give a warning they can see, offer a small choice — “one more slide or wave bye-bye?” — keep the routine the same, and stay calm and close.';
 if(/\b(?:bath|shoes on|preschool|diaper|toothbrush|teeth|bedtime|cleanup|clean ?up)\b/i.test(m))return 'Make the routine a game: sing the same short song, offer a small choice, and do one step at a time. Predictable and playful beats a power struggle.';
 if(/\b(?:cries when I leave|leave for work|separation)\b/i.test(m))return 'Saying bye is hard. Keep the goodbye routine short and the same, say when you will return, and leave them close to a trusted adult.';
 if(/\b(?:leaned into|into my lap|settled and leaned)\b/i.test(m))return 'Lovely — stay close in your lap, slow down, and let a quiet song or story carry this calm moment. No need to restart the game.';
 if(/\b(?:hummed|humming|rocked|rocking)\b/i.test(m))return 'Your humming and slow rocking worked. Keep that same calm rhythm going, soft and slow, and let them set when it changes.';
 if(/\byawn\w*\b/i.test(m))return 'That yawn is the cue: wind down to a quiet song, cuddle, and rest. Save big play for after sleep.';
 if(/\bupset (?:about|because|and|but)\b|\bis upset\b/i.test(m))return 'They feel upset, and that makes sense. Stay close and calm, name it in a few words, and offer a safe choice instead.';
 if(/\b(?:banana|mash\w*)\b/i.test(m))return 'Perfect safe swap: mash together with the spoon, take turns, and narrate soft and squishy. That is the game now.';
 if(/\b(?:mouths|mouthing)\b/i.test(m))return 'Mouthing is how babies explore. Offer one large, soft, clean cushion, too big to fit in their mouth, to squeeze and pat, and watch closely — no small parts, and no small balls.';
 if(/\b(?:climb|jump)\b/i.test(m))return 'Keep it low and soft: cushions on the floor, an adult right there, and a move-and-freeze body game instead of climbing furniture.';
 if(/\b(?:wet hands|wipes them|hates getting)\b/i.test(m))return 'Okay — dry hands it is. Offer a towel to wipe, let them choose dry or pretend splash, and never push touching.';
 if(/\b(?:pours?|pouring|spills?)\b/i.test(m))return 'Pouring is the game. Put a towel under the cups, use a little cool water, and narrate: “Pour… spill! Wipe together.”';
 if(/\b(?:spins?|spinning)\b/i.test(m))return 'Spinning is fun vestibular play. Clear a soft safe space, spin together, then stop and sit when dizzy.';
 if(/\bthrow\w* food\b|\bfood\b[^.]*\bhighchair\b/i.test(m))return 'Throwing food is cause-and-effect learning. Stay calm, offer a small choice — “food on the tray or all done?” — and end the meal kindly if throwing continues.';
 if(/\b(?:quiet|quieter|noisy|noise|loud)\b/i.test(m))return state?.flex?.mode==='no-toy'?'Keep it no-toy and soft: turn down background sound, whisper the script, and slow every move down.':'Turn down the background sound, slow down, and whisper the script instead of narrating at full volume.';
 if(/\bstomp\w*\b/i.test(m))return 'Stomping is big-body play. Make soft feet: stomp, stomp, freeze — then tiptoe slow and quiet, like a mouse.';
 if(/\b(?:threw|throwing|throws|thrown|tossed)\b/i.test(m))return 'Swap the hard toy for a rolled sock. Follow their interest in tossing it before gently trying the game.';
 if(stopSignal(m))return 'All done — hold them, you are done. No new game.';
 if(disengagedSignal(m))return 'Follow their lead and let that game go; a gentle no-toy option is below if they settle near you.';
 return '';
}
