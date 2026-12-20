// Pure PlayAlong logic extracted verbatim from dist/index.html (Expo logic port).
// No React, DOM, storage, or network dependencies. Parity: app/tests/logic-parity.test.mjs
export interface Flex { minutes?: number; energy?: 'calm' | 'big'; materials?: string; mode?: 'no-toy'; months?: number; interest?: string; zeroPrep?: boolean; }
export interface LogicState { flex?: Flex; intake?: { interest?: string }; start: number; storyVariant?: number; }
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

export function interestItems(t?: string | null): string[]{
 const cleaned=String(t||'').toLowerCase().replace(/^(she|he|they|my child|my kid)\s+(loves?|likes?|is into)\s+/,'').replace(/^(loves?|likes?)\s+/,'');
 const items=cleaned.split(/,|\band\b/).map(x=>x.trim().replace(/^(making|playing with|playing)\s+/,'').replace(/[.!?]+$/,'')).filter(x=>x&&!/^(skip|none|not sure)$/.test(x));
 return [...new Set(items)].slice(0,3).length?[...new Set(items)].slice(0,3):['a favorite toy'];
}

export function interestUpdate(note: string): string | null{
 const m=String(note).trim().match(/^(?:update|change|set)(?:\s+(?:her|his|their))?\s+interest(?:\s+to|\s+is)?\s+(.+)$/i)
  ||String(note).trim().match(/^(?:she|he|they|my child|my kid)\s+(?:now\s+)?(?:loves?|likes?|is into)\s+(.+)$/i)
  ||String(note).trim().match(/^(?:now\s+)?(?:loves?|likes?)\s+(.+)$/i);
 if(!m)return null;
 const interest=m[1].trim().split(/,?\s+we (?:only )?have\b|\s+and \d+\s*(?:min|minute)/i)[0].replace(/[.!?]+$/,'').slice(0,120);
 return interest&&!/^(it|that|this|playing|the game)$/i.test(interest)?interest:null;
}

export function heroEmoji(t?: string | null): string{const x=String(t||'').toLowerCase();return /dino/.test(x)?'🦕':/block|build/.test(x)?'🧱':/soup|cook|kitchen/.test(x)?'🍲':/car|truck|train/.test(x)?'🚗':/bubble|water|puddle|splash/.test(x)?'🫧':/cat|kitten/.test(x)?'🐱':/song|sing|music|dance/.test(x)?'🎵':/book|story/.test(x)?'📖':/ball/.test(x)?'⚽':/dog|puppy/.test(x)?'🐶':/bird/.test(x)?'🐦':/fish|shark|whale/.test(x)?'🐠':/plane|rocket|space/.test(x)?'🚀':/sock|shoe/.test(x)?'🧦':'🌈';}

export function disengagedSignal(note: string): boolean{if(/happily|smiling|laughing|kept playing|kept building|reaching for|no to stopping|wants more|asking for more|never looked away|loves it/i.test(String(note)))return false;return /\b(?:isn'?t|is not|not|won'?t|doesn'?t|does not|never)\s+(?:playing|interested|touching|touch|using|looking at|into it)\b|\bignoring\b|\blost interest\b|\bno toys?\b|\bwithout (?:a |any )?toys?\b|\b(?:dropped|pushed|closed) (?:it|that|the (?:toy|bin|book|spoon))\b|\bpush(?:es|ed)? (?:it|that|the \w+) away\b|\b(?:walked|wandered|crawled|ran|went) (?:away|off)\b|\bwandering (?:off|away)\b|\b(?:walked|crawled|ran|wandered) to the (?:window|door|kitchen|couch|rug)\b|\bturned (?:her |his |their )?back\b|\bturned away\b|\ball done\b|\bstop please\b|\bsaid ["']?no\b|\bno (?:blocks|read|more)\b|\bboring\b|\bwants? to be held\b|\bfussed\b|\bshakes? (?:her|his|their) head\b|\bsays? done\b|\bsaying stop\b|\bgets up and leaves\b|\b(?:staring|glazed|zoned out)\b|\blay(?:ing)? on the (?:rug|floor)\b|\bsquirming away\b|\bwants? down\b|\b(?:shoved|pushed|knocked|swept) [^.,;]{0,30}\baside\b[^.]*\b(?:instead|away|crawled|walked|wandered)\b|\b(?:crawled|walked|wandered|ran|went|headed) (?:toward|towards|over to)\b[^.]*\binstead\b|\bdid ?n[o']t even look\b|\bnever (?:even )?looked(?! away)\b|\b(?:gazed|staring) at the (?:ceiling|fan|wall|window)\b|\bone glance and (?:wandered|walked|went|turned)\b|\bsaid no thanks to the\b|\b(?:that|it) (?:did ?n[o']t|does ?n[o']t|did not|does not) work\b|\bnot working\b|\btoo (?:complicated|complex|hard)\b|\bdid ?n[o']t work\b/i.test(String(note));}

export function noToySignal(note: string): boolean{return disengagedSignal(note);}

export function parseFlex(note: string): Flex{
 const t=String(note||''),low=t.toLowerCase(),flex: Flex = {};
 const mins=low.match(/\b(\d{1,2})\s*(?:min|minute)/);const wordMins={two:2,three:3,four:4,five:5,ten:10,fifteen:15,twenty:20,thirty:30};const spelled=low.match(/\b(two|three|four|five|ten|fifteen|twenty|thirty)\s*(?:min|minute)/);if(mins&&!/\b(?:leave|leaving|in \d+ minutes we|minutes to leave)\b/.test(low))flex.minutes=Math.min(30,Math.max(1,Number(mins[1])));else if(spelled)flex.minutes=wordMins[spelled[1] as keyof typeof wordMins];
 if(/\b(?:tired|sleepy|nap|napping|calm|calmer|quiet|quieter|hushed|wind down|overstimulated)\b/.test(low))flex.energy='calm';
 else if(/\b(?:wired|hyper|bouncy|bouncing off the walls|wiggly|full of energy|lots of energy|more energy|needs? to move)\b/.test(low))flex.energy='big';
 const mat=/\b(?:just|only) (?:wants?|turned|a minute)\b/.test(low)?null:low.match(/\b(?:only have|we have|just have|using|with only|only|just)\s+([^.,;]+)/);
 if(mat&&!/^\s*(?:\d+\s*(?:min|minute)|a minute)/.test(mat[1])&&!dangerousThing(mat[1])&&/\b(?:socks?|pillows?|cardboard|scarf|paper plates?|blanket|cushions?|washcloth|napkins?|cups?|blocks?|balls?|books?|cloth|towel|spoon|bowl|stuffed|toys?|boots?|cape|voice|hands?)\b/.test(mat[1]))flex.materials=mat[1].trim().replace(/^(?:is|are)\s+/,'').replace(/\s+and\s+(?:\d+\s*(?:min|minute).*)$/,'').replace(/\s+(?:at|in) [^ ]+ (?:house|room).*$/,'').replace(/\s+and (?:she|he|they) (?:is|are).*$/,'').replace(/\s+to fill.*$/,'').slice(0,60);
 // Hard constraints a parent states are not preferences: zero prep / one
 // hand / hands full means nothing to fetch and a voice-and-body game;
 // melting down or "10 seconds" means quiet and tiny, never loud setup.
 if(/\b(?:zero prep|no prep|no setup|nothing to (?:fetch|get|find)|one hand|one-handed|hands? (?:are )?full|holding (?:the )?baby|can'?t (?:get up|fetch|grab))\b/i.test(low)){flex.zeroPrep=true;flex.mode='no-toy';delete flex.materials;}
 if(/\b(?:melting down|melted down|meltdown|inconsolable|10 seconds|ten seconds)\b/i.test(low)){flex.mode='no-toy';flex.energy='calm';}
 if(noToySignal(t))flex.mode='no-toy';
 const ageM=parseMonths(t.replace(/^.*?(\d+(?:\.\d+)?\s*(?:months?|years?|yrs?)).*$/,'$1'));
 if(/\b\d+(?:\.\d+)?\s*(?:months?|years?|yrs?)\b/.test(low)&&ageM!==null&&ageM>=6&&ageM<=36)flex.months=ageM;
 const upd=interestUpdate(t);if(upd&&!dangerousThing(upd))flex.interest=upd;
 else {const love=low.match(/\b(?:loves?|likes?|into|obsessed with)\s+([^.,;]+)/);if(love&&!dangerousThing(love[1]))flex.interest=love[1].trim().slice(0,120);}
 return flex;
}

export function flexibleGame(state: LogicState, note: string = '', cycle: number = 0): FlexibleGame{
 const parsed=parseFlex(note);const flex={...(state.flex||{}),...parsed};if(!parsed.mode&&(parsed.materials||parsed.interest))delete flex.mode;
 if(parsed.zeroPrep){flex.mode='no-toy';delete flex.materials;}
 // Transition games must complete the transition inside the game, with
 // the exact words to say — never a side activity that skips the job.
 const transition=(title:string,prompt:string,script:string,watch:string):FlexibleGame=>({track:2,title,prompt,script,watch,why:'The game finishes the transition itself, one tiny step at a time.',r:Math.max(0,Math.min(5,state.start)),variant:0,cycle,flex:{...flex,interest:flex.interest||state.intake?.interest||'playing together'}});
 if(/\b(?:hand ?wash\w*|wash\w* (?:her |his |their )?hands|refuses? to wash)\b/i.test(note))return transition('Soap-bubble hand wash','At the sink together: wet hands under the tap, add soap, rub palms and backs while you count the bubbles, then rinse every bubble off under the water and dry hands. The washing is the game — soap on, bubbles counted, rinse clean.', '“Wet hands… soap on! Rub, rub — count the bubbles: one, two, three. Rinse them all away… clean hands!”','Rubbing soapy hands, watching bubbles rinse off, or holding hands under the water.');
 if(/\b(?:toothbrush|brush(?:ing)? (?:her |his |their )?teeth|refuses? (?:the )?toothbrush)\b/i.test(note))return transition('Brush-the-teeth train','Put toothpaste on the brush together, brush top teeth, then bottom teeth, then let them hold the brush for their turn. Finish by spitting or wiping and putting the brush back.','“Brush on top… chugga chugga. Brush on the bottom… your turn to drive!”','Opening for the brush, holding it, or copying one brushing move.');
 if(/\b(?:clean ?up|tidy|put (?:the )?toys away|refuses? to clean)\b/i.test(note))return transition('One-thing-away race','Pick one thing together, carry it to its home, and drop it in. Cheer, then offer one more or all done. Every trip actually puts something away.','“One thing goes home… plop! You did it. One more, or all done?”','Carrying one thing to its home or dropping it in.');
 if(/\b(?:shoes? on|put (?:her |his |their )?shoes|refuses? (?:her |his |their )?shoes)\b/i.test(note))return transition('Shoe-on wiggle','Sit together, wiggle toes, slide one foot into the shoe, press the strap or heel down, then do the other foot the same way. Both shoes end up on feet.','“Wiggle toes… foot in! Stomp, stomp. Other foot… foot in! Ready to go.”','Wiggling toes, pushing a foot in, or stomping a shoe on.');
 const rawInterest=flex.interest||state.intake?.interest||'playing together';const interest=dangerousThing(rawInterest)?'playing together':rawInterest;
 const items=interestItems(interest),lead=items[0],emoji=heroEmoji(interest+' '+(flex.materials||''));
 const mats=flex.materials||null,time=flex.minutes?flex.minutes+'-minute ':'',calm=flex.energy==='calm',big=flex.energy==='big';
 let games: Game[];
 if(flex.mode==='no-toy'&&calm)games=[
  {track:1,title:'Quiet no-toy whisper song: '+lead,prompt:'Put the toy down — no toy needed. Sit close, whisper the song, tap knees softly, sway slow, then freeze. Copy whatever soft sound or move they offer.',script:'“No toy, just us. Soft tap, soft tap — freeze… Again, quieter?”',watch:'A soft tap, sway, freeze, whisper, or look back at you.',why:'Quieter and no-toy: soft body, whisper song, and copying them — nothing to hold, nothing loud to get right.'},
  {track:3,title:'Quiet no-toy story hands: '+lead,prompt:'Use only your hands as the '+lead+'. Whisper while it peeks, hides behind your back, and pops out slowly for a hello. Pause so they can make their hands answer.',script:'“Shhh… where did '+lead+' go? … Peek. Hello, '+lead+'.”',watch:'Peeking, hiding hands, waving, or a soft sound for hello.',why:'Quieter no-toy pivot: a tiny whispered story with hands when toys are not landing.'},
  {track:2,title:'Quiet no-toy copy-cat sway',prompt:'Do one slow, quiet body move — sway, stretch tall, or tap shoulders softly — then stop and copy their move back, however small. Keep voices to a whisper.',script:'“I move slowly… you move… I copy you.”',watch:'Any slow move or soft sound they offer for you to copy.',why:'Quieter no-toy pivot: following their body lead softly de-escalates better than re-offering the toy.'}];
 else if(flex.mode==='no-toy')games=[
  {track:1,title:'No-toy body song: '+lead,prompt:'Put the toy down — no toy needed. Sit face to face, tap knees together, clap once, then freeze. Copy whatever sound or move they offer and turn it into the next verse about '+lead+'.',script:'“No toy, just us. Tap, tap, clap — freeze! … You did it. Again?”',watch:'A tap, clap, freeze, sound, or look back at you.',why:'They are not playing with the toy, so we de-escalate: body, song, and copying them — nothing to hold, nothing to get right.'},
  {track:3,title:'No-toy story hands: '+lead,prompt:'Use only your hands as the '+lead+'. Make it peek, hide behind your back, and pop out for a hello. Pause so they can make their hands answer.',script:'“Where did '+lead+' go? … Peek! Hello, '+lead+'!”',watch:'Peeking, hiding hands, waving, or a sound for hello.',why:'No-toy pivot: a tiny story with hands when toys are not landing.'},
  {track:2,title:'No-toy copy-cat moves',prompt:'Do one slow body move — sway, stomp softly, or stretch tall — then stop and copy their move back, however small. Keep it '+(calm?'slow and whispery':'playful and short')+'.',script:'“I move… you move… I copy you!”',watch:'Any move or sound they offer for you to copy.',why:'No-toy pivot: following their body lead de-escalates better than re-offering the toy.'}];
 else games=[
  {track:2,title:emoji+' '+time+lead+' play'+(mats?' with '+mats:''),prompt:'Start with what you have'+(mats?' — '+mats:'')+'. Take one '+(big?'big, bouncy':calm?'slow, quiet':'playful')+' turn themed on '+lead+', pause, and copy their next move. '+(flex.minutes?'Keep it to about '+flex.minutes+' minutes and end on a win.':'End whenever they drift.'),script:'“'+lead+' time! '+(big?'Big move… freeze!':calm?'Softly, softly… your turn.':'Your turn — what happens next?')+'”',watch:'A look, reach, sound, or move they chose themselves.',why:'Built from your words — '+interest+(mats?', materials: '+mats:'')+(flex.minutes?', '+flex.minutes+' minutes':'')+(flex.energy?', energy: '+flex.energy:'')+' — not a fixed catalog game.'},
  {track:1,title:emoji+' Choose the '+lead+' way',prompt:'Offer two ways to play '+lead+(mats?' using '+mats:'')+' — '+(calm?'whisper or sway':'fast or slow')+'. Let them choose by look, point, gesture, or word, then do their choice together.',script:'“'+lead+': this way or that way? … You chose it!”',watch:'Choosing, then joining the chosen way.',why:'Same flexible setup, now practicing making a choice.'},
  {track:3,title:emoji+' Tiny '+lead+' story',prompt:'Act out a three-beat '+lead+' story'+(mats?' with '+mats:' with hands and voices')+': hello, a little problem, a happy ending. Pause before the ending for their idea.',script:'“Once there was '+lead+'… oh no! … How does it end?”',watch:'A sound, gesture, or idea for the ending.',why:'Same flexible setup as a pretend story.'}];
 const g=games[Math.abs(cycle)%games.length];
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

export function physicalDangerSignal(m: string): boolean{return /\b(?:jump(?:s|ed|ing)? off|top of the slide|climb\w* (?:up )?(?:high|to the top)|pulls? (?:the )?(?:real )?(?:cat|dog)(?:'s)? tail|hurt(?:s|ing)? the (?:cat|dog)|(?:standing|stood) (?:up )?in the (?:tub|bath|bathtub)|standing on the (?:chair|table|counter)|on top of the (?:bookshelf|shelf|counter)|climbed onto the (?:counter|table|shelf)|put [^.,;]{0,40}(?:beads?|coins?|marbles?|grapes?|small [^.,;]{0,20}) in (?:his|her|their) mouth)\b/i.test(String(m));}

export function developmentalConcern(message: string): boolean{
 const m=String(message).toLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g," ").trim();
 const milestone=/\b(?:developmental delay|delayed|milestones?|developmental screening|early intervention|behind for (?:their|her|his) age|diagnos(?:e|is)|autism|gifted|zero words|no words at all|few words|only (?:a few|\d+) words|barely (?:talks?|speaks?|says)|late talker|speech delay|language delay)\b/;
 const skillLoss=/\bused to\b.{0,60}\b(?:never|no longer|not anymore|stopped)\b|\b(?:lost|losing|regressed|regression) (?:a |previously learned |the )?(?:skills?|words?|language|speech|ability)\b|\b(?:used to|previously) (?:say|speak|talk|point|walk|wave)\b.{0,80}\b(?:no longer|not anymore|stopped|can't|doesn't|isn't)\b|\bstopped (?:talking|speaking|pointing|walking|waving|saying|using)(?:\b|$)/;
 const ability=/\b(?:not|isn't|aren't|never|doesn't|can't|cannot) (?:yet |really )?(?:says?|saying|talks?|talking|speaks?|speaking|points?|pointing|walks?|walking|wav(?:e|es|ing))\b|\b(?:no words|no gestures|no eye contact|speech|language|language skills|skill loss)\b/;
 const concern=/\b(?:worr(?:y|ied)|concern(?:ed)?|normal|delay|should|never|not yet|no words)\b/;
 return milestone.test(m)||skillLoss.test(m)||(ability.test(m)&&concern.test(m));
}

export function localOnlySignal(m: string): boolean{return emergencySignal(m)||developmentalConcern(m)||!!dangerousMaterial(m)||physicalDangerSignal(m)||disengagedSignal(m);}

export function adaptation(message: string, state?: LogicState): string{
 if(emergencySignal(message))return 'This sounds urgent — stop play and get help now: call your local emergency number or Poison Control, and follow their instructions. Do not wait on a play coach.';
 if(developmentalConcern(message))return 'That worry makes sense, and a play session can’t tell you whether there’s a delay — I won’t guess or just reassure you. Please share what you’ve noticed with their pediatrician and ask about a developmental screening and early intervention; you can also contact your local early-intervention program directly (in the US, Part C / Child Find) without waiting for a referral. If a skill they used to have is gone, mention that promptly. For play today, follow what interests them with the gentle game below.';
 if(dangerousThing(message)&&/\b(?:only have|we have|play with|using|handy|props?)\b/i.test(message))return 'Those are not safe play materials for a toddler. Put them away and use a large soft cloth, pillow, or ball instead, with an adult right there.';
 const m=String(message);
 if(/\b(?:(?:beads?|coins?|marbles?|grapes?|small [^.,;]{0,20}) in (?:his|her|their) mouth|chewing on (?:small|a bead|a coin))\b/i.test(m))return 'Safety first: calmly take the small pieces out of their mouth and put them away out of reach, with an adult right there. Swap in one large soft block to bang instead.';
 if(/\b(?:standing|stood) (?:up )?in the (?:tub|bath|bathtub)\b/i.test(m))return 'Safety first: hold them steady, sit them down in the tub, and turn the hot water off. Bath play stays seated with an adult right there.';
 if(/\b(?:coins?|plastic bags?|marbles?|small parts|batteries)\b/i.test(m))return 'Keep coins, marbles, and plastic bags away — choking and suffocation risks. Use a large soft cloth or ball instead, with an adult right there.';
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
 if(/\b(?:mouths|mouthing)\b/i.test(m))return 'Mouthing is how babies explore. Offer one large, soft, washable toy to mouth and bang, and watch closely — no small parts.';
 if(/\b(?:climb|jump)\b/i.test(m))return 'Big body energy! Make a safe soft landing with pillows, stay close as the adult, and turn climbing and jumping into a move-and-freeze body game.';
 if(/\b(?:wet hands|wipes them|hates getting)\b/i.test(m))return 'Okay — dry hands it is. Offer a towel to wipe, let them choose dry or pretend splash, and never push touching.';
 if(/\b(?:pours?|pouring|spills?)\b/i.test(m))return 'Pouring is the game. Put a towel under the cups, use a little cool water, and narrate: “Pour… spill! Wipe together.”';
 if(/\b(?:spins?|spinning)\b/i.test(m))return 'Spinning is fun vestibular play. Clear a soft safe space, spin together, then stop and sit when dizzy.';
 if(/\bthrow\w* food\b|\bfood\b[^.]*\bhighchair\b/i.test(m))return 'Throwing food is cause-and-effect learning. Stay calm, offer a small choice — “food on the tray or all done?” — and end the meal kindly if throwing continues.';
 if(/\b(?:quiet|quieter|noisy|noise|loud)\b/i.test(m))return state?.flex?.mode==='no-toy'?'Keep it no-toy and soft: turn down background sound, whisper the script, and slow every move down.':'Turn down the background sound, slow down, and whisper the script instead of narrating at full volume.';
 if(/\bstomp\w*\b/i.test(m))return 'Stomping is big-body play. Make soft feet: stomp, stomp, freeze — then tiptoe slow and quiet, like a mouse.';
 if(/\b(?:threw|throwing|throws|thrown|tossed)\b/i.test(m))return 'Swap the hard toy for a rolled sock. Follow their interest in tossing it before gently trying the game.';
 return '';
}
