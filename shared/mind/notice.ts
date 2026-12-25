/**
 * Reading a roleplay message for what it does TO the character, with no model.
 *
 * The sender is "I" (or a third person in narration) and the character is "you".
 * Rules match families of verbs and nouns together with who receives them, then
 * guards throw out what never happened: denied, supposed, remembered or a figure
 * of speech. Weak guesses are left out entirely; a false blow is worse than a miss.
 */

type Channel = 'say' | 'act';

interface Rule {
  ids: string[];
  w: number;
  re: RegExp;
  /** Only meaningful as speech, or only as something done. */
  in?: Channel;
  /** The words themselves carry the negation or the supposing, so no guard applies. */
  raw?: boolean;
  /** Still counts after "if": "if you move, I will shoot". */
  cond?: boolean;
}

// Shared word families. Bounded gaps only, so every pattern stays linear.
const MACRO: Record<string, string> = {
  _: "(?:[\\w'-]+ ){0,3}?",
  ME: '(?:me|us)',
  BODY: '(?:face|cheek|jaw|head|skull|hair|neck|throat|arms?|wrists?|hands?|fingers?|shoulders?|waist|chest|stomach|gut|belly|ribs?|back|legs?|knees?|thighs?|hips?|collar|chin|mouth|lips?|ears?|nose|forehead|temple|side|ankles?|body|eyes?)',
  GUN: '(?:gun|pistol|rifle|shotgun|revolver|firearm|crossbow|knife|blade|sword|dagger|machete|axe|razor|cleaver|spear|weapon|bat|crowbar|hammer|whip)',
  SB: '(?:him|her|them|(?:the|a|an) (?:old )?(?:boy|girl|child|kid|man|woman|beggar|dog|puppy|cat|prisoner|servant|stranger|waiter)|your (?:friend|sister|brother|mother|mom|father|dad|son|daughter|dog))',
  KIN: '(?:mother|mom|mum|father|dad|brother|sister|son|daughter|wife|husband|friend|partner|grandma|grandpa|dog|cat)',
};

const rules: Rule[] = [];
const add = (ids: string, w: number, src: string, opt: Partial<Rule> = {}) => {
  const full = src.replace(/\{(\w+)\}/g, (m, k) => MACRO[k] ?? m);
  rules.push({ ids: ids.split(' '), w, re: new RegExp(full, 'gm'), ...opt });
};
const say = (ids: string, w: number, src: string, opt: Partial<Rule> = {}) => add(ids, w, src, { in: 'say', ...opt });
const act = (ids: string, w: number, src: string, opt: Partial<Rule> = {}) => add(ids, w, src, { in: 'act', ...opt });

// ---------------------------------------------------------------- body
act('struck', 0.85, "\\b(?:slap(?:s|ped)?|punch(?:es|ed)?|kick(?:s|ed)?|hits?|strikes?|struck|backhand(?:s|ed)?|smack(?:s|ed)?|whip(?:s|ped)?|beats?|stomp(?:s|ed)?(?: on)?|headbutt(?:s|ed)?|elbow(?:s|ed)?|knee(?:s|d)|shov(?:e|es|ed)|chok(?:e|es|ed)|strang(?:le|les|led)|stab(?:s|bed)?|bit(?:es)?|claw(?:s|ed)?|whack(?:s|ed)?|clock(?:s|ed)|wallop(?:s|ed)?|thump(?:s|ed)?|thrash(?:es|ed)?|flog(?:s|ged)?|lash(?:es|ed)?|swat(?:s|ted)?|bash(?:es|ed)?|batter(?:s|ed)?|pummel(?:s|ed)?|bludgeon(?:s|ed)?|jab(?:s|bed)?|slash(?:es|ed)?|burn(?:s|ed)?|cuts?|scratch(?:es|ed)?|cracks?|cracked|rams?|rammed|smash(?:es|ed)?) (?:you\\b(?! (?:a|an|some|the)\\b)|(?:the (?:back|side|top) of )?your {_}{BODY}\\b)");
act('struck', 0.75, "\\b(?:fist|knee|elbow|boot|foot|palm|hand|forehead|heel|knuckles) (?:\\w+ ){0,3}?(?:into|across|against) (?:the (?:back|side|top) of )?your {BODY}\\b(?<!(?:rests?|puts?|places?|lays?) .{0,40})");
act('struck', 0.8, "\\b(?:throws?|threw|flings?|flung|hurls?|hurled|slams?|slammed|smash(?:es|ed)?|cracks?|cracked) {_}(?:at|into|against|across|down on|over) (?:you\\b|your {BODY}\\b)");
act('struck', 0.8, "\\b(?:throws?|threw|slams?|slammed|knocks?|knocked|drags?|dragged|flings?|flung|push(?:es|ed)?) you (?:\\w+ )?(?:against|into|to the|onto the|down|off|across|over)\\b");
act('struck', 0.8, "\\b(?:drives?|drove|sinks?|sank|buries|buried|lands?|landed|swings?|swung|plants?|brings?|brought) {_}(?:fist|knee|elbow|boot|foot|palm|belt|bat) {_}(?:into|across|at|against|down on) (?:you\\b|your\\b)");
act('struck', 0.75, "\\b(?:fist|palm|boot|belt|whip|slap|punch|blow) {_}(?:connects|lands|cracks|crashes|catches|slams|meets) {_}(?:you\\b|your {BODY}\\b)");
act('struck', 0.75, "\\b(?:squeez(?:e|es|ed)|tighten(?:s|ed)?) {_}(?:around|on) your (?:throat|neck)\\b|\\b(?:hand|hands|fingers) {_}(?:around|round) your (?:throat|neck) {_}(?:squeez|tighten)");
act('struck', 0.7, "\\b(?:twists?|twisted|wrench(?:es|ed)?|digs? {_}into|crush(?:es|ed)?) your {BODY}\\b");
act('struck', 0.7, "\\b(?:fist|palm|boot|knee|elbow) {_}(?:into|across) your {BODY}\\b");

say('threatened', 0.8, "\\b(?:i will|i am going to|i am about to|i swear i will|let me) (?:(?!not |never )\\w+ )?(?:kill|hurt|break|end|ruin|destroy|beat|gut|skin|bury|cut|slit|snap|strangle|shoot|stab|hit|slap|punish|crush|burn|make you (?:pay|regret|suffer|sorry|bleed|scream)) {_}(?:you\\b|your\\b|{SB}|{ME}\\b)", { cond: true });
say('threatened', 0.75, "\\b(?:i will|i am going to) (?:make you (?:pay|regret|suffer|sorry|bleed|scream)|find where you)\\b|\\bor else\\b|\\byou (?:will|are going to) (?:regret|pay for|be sorry)\\b|\\byou are (?:so )?dead\\b|\\b(?:last|final) warning\\b|\\bwatch your back\\b|\\b(?:do not|not) make me\\b|\\byou do not want to (?:find out|know what)\\b", { raw: true });
say('threatened', 0.75, "\\b(?:move|scream|run|try (?:it|that)|say (?:a|one) word|tell (?:anyone|anybody|them|him|her)) (?:and|,) (?:i|you are|you will)\\b|\\bif you {_}(?:i will|i am going to|you will|your)\\b {_}(?:kill|shoot|hurt|regret|pay|die|dead|break|sorry|end)", { cond: true, raw: true });
say('threatened', 0.65, "\\b(?:you have (?:until|till)|or) {_}(?:your {KIN}|you) (?:pays?|dies?|gets hurt|is dead)\\b|\\byour {KIN} (?:pays|dies)\\b(?! (?:the|my|for (?:dinner|lunch|it|the)))|\\bit would be a (?:shame|pity) if (?:something|anything) (?:happened|were to happen)\\b", { raw: true });
act('threatened', 0.75, "\\b(?:raises?|raised|lifts?|lifted|draws? back|drew back|cocks? back|pulls? back) (?:my|his|her|their|a|the) (?:\\w+ )?(?:hand|fist|arm|belt|cane|bat|whip)\\b");
act('threatened', 0.7, "\\b(?:takes? off|took off|unbuckles?|unbuckled|slides? off|pulls? off|folds?|doubles? over|snaps?|wraps?) (?:my|his|her|their|the) (?:leather )?belt\\b|\\byou see the (?:belt|whip|cane|strap)\\b|\\b(?:cracks?|cracked) (?:my|his|her|their) knuckles\\b|\\b(?:shakes?|shook) (?:my|his|her) fist at you\\b");

act('weapon', 0.85, "\\b(?:points?|pointed|aims?|aimed|levels?|levelled|leveled|trains?|trained|waves?|waved|presses?|pressed|holds?|held|jabs?|swings?|swung) {_}{GUN} {_}(?:at|to|against|toward|towards|on|into|under) (?:you\\b|your\\b)");
act('weapon', 0.8, "\\b(?:draws?|drew|pulls? out|pulled out|pulls?|pulled|unsheathes?|unsheathed|brandish(?:es|ed)?|whips? out|cocks?|cocked|loads?|flicks? open) (?:a|an|my|his|her|their|the) (?:\\w+ )?(?:gun|pistol|rifle|shotgun|revolver|knife|blade|sword|dagger|machete|weapon|switchblade)\\b");
add('weapon', 0.8, "\\b(?:gun|pistol|rifle|shotgun|revolver|knife|blade|sword|dagger|barrel|muzzle|switchblade) {_}(?:at|to|against|toward|towards|under|between) your {BODY}\\b|\\b(?:gun|pistol|rifle|knife|blade) (?:is )?(?:pointed|aimed) at you\\b|\\b(?:points?|pointing|aims?|aiming) {_}(?:gun|pistol|rifle|shotgun|knife) at (?:you|{ME})\\b");
act('weapon', 0.7, "\\byou see (?:the|a) (?:belt|whip|gun|knife|blade|cane)\\b");
act('weapon', 0.6, "\\b(?:raises?|raised|lifts?|lifted) (?:my|his|her|their|a|the) (?:\\w+ )?(?:belt|whip|cane|bat|gun|knife|sword|axe|hammer)\\b");

add('raised_voice', 0.75, "\\b(?:shout(?:s|ed|ing)?|yell(?:s|ed|ing)?|roar(?:s|ed|ing)?|bellow(?:s|ed|ing)?|snarl(?:s|ed)?|bark(?:s|ed) at|scream(?:s|ed|ing)? (?:at|in your)|raises? (?:my|his|her|their) voice|voice (?:rises|booms|thunders|cracks like))\\b");

act('cornered', 0.75, "\\b(?:corner(?:s|ed|ing)? you|traps? you|trapped you|blocks?|blocked|blocking|bars?|barring) (?:\\w+ )?(?:the|your|you|every|any) (?:\\w+ )?(?:door|doorway|way|path|exit|escape|stairs)\\b|\\b(?:corner(?:s|ed|ing)? you|loom(?:s|ed|ing)? over you|towers? over you|towering over you|crowds? you|boxes? you in|hems? you in)\\b");
act('cornered', 0.7, "\\b(?:your back (?:hits|meets|is (?:to|against)|presses)|back(?:s|ed|ing)? you (?:up )?(?:into|against|to)) {_}(?:wall|corner|door|counter|shelf|tree|fridge|table|desk|fence|car|bed)\\b|\\b(?:between you and the (?:door|exit|stairs)|on either side of (?:you|your head)|nowhere (?:left )?to (?:go|run))\\b|\\b(?:surround(?:s|ed|ing)? you|closes? in (?:on|around) you)\\b");

act('restrained', 0.8, "\\b(?:grab(?:s|bed)?|grips?|gripped|seiz(?:e|es|ed)|clamp(?:s|ed)?|yank(?:s|ed)?|clutch(?:es|ed)?|catch(?:es)?|caught) (?:you by (?:the|your) \\w+|(?:(?:a fistful of|both(?: of)?) )?your (?:wrists?|arms?|hair|collar|shirt|throat|neck|ankles?|jaw|chin|shoulders?)\\b|you\\b(?! (?:a|an|some|the|up)\\b))");
act('restrained', 0.8, "\\b(?:pins?|pinned|ties?|tied|binds?|bound|chains?|chained|shackles?|shackled|handcuffs?|handcuffed|cuffs?|cuffed|gags?|gagged|straps?|strapped) (?:you\\b(?! (?:a|an|some)\\b)|your {BODY}\\b)");
act('restrained', 0.8, "\\b(?:holds?|held|forces?|forced|pushes|pushed) you (?:\\w+ )?down\\b|\\b(?:locks?|locked|shuts?|bolts?) (?:you (?:in|inside|up)|the (?:door|gate|cell) (?:behind|on) you)\\b|\\b(?:will not|refus(?:es|ing) to) let (?:you )?go\\b", { raw: true });
add('restrained', 0.75, "\\byou are (?:locked (?:in|inside)|tied (?:up|to)|chained|handcuffed|strapped)\\b|\\b(?:ropes?|cuffs|chains) (?:bite|cut|dig)s? into your\\b");

act('touched', 0.65, "\\b(?:puts?|places?|placed|rests?|rested|lays?|laid|slides?|slid|sets?) (?:a|my|his|her) (?:\\w+ )?(?:hand|arm|palm|fingers?) (?:on|over|around|along|up|down) your {BODY}\\b");
act('touched', 0.65, "\\b(?:runs?|ran|trails?|trailed|traces?|traced|drags?) (?:a|my|his|her) (?:\\w+ )?(?:hand|fingers?|fingertips?) (?:down|up|along|over|across|through) your\\b|\\b(?:touch(?:es|ed)?|pats?|patted|pok(?:es|ed)|grop(?:es|ed)) (?:you\\b|your {BODY}\\b)|\\b(?:ruffles?|ruffled|tugs? (?:on|at)?) your (?:hair|sleeve)\\b");

add('injury', 0.75, "\\b(?:bleed(?:s|ing)?|blood (?:is )?(?:pour|drip|run|trickl|gush|seep|soak|spurt|well|everywhere)\\w*|(?:covered|soaked) in blood|wound(?:ed|s)?|gash(?:es)?|unconscious|concussion|fractured|dislocated|(?:broken|shattered) (?:arm|leg|rib|ribs|nose|wrist|ankle|jaw|bone)|(?:bone|arm|leg|rib|wrist|ankle|nose) {_}(?:snaps|breaks|cracks|shatters)|limp(?:s|ing) badly|in (?:so much |terrible |agonising |agonizing )?pain|(?:you|i) (?:are|am) (?:badly )?hurt)\\b");
act('pursued', 0.75, "\\b(?:chas(?:es|ed|ing)|hunt(?:s|ed|ing)|stalk(?:s|ed|ing)|pursu(?:es|ed|ing)|tail(?:s|ed|ing)) (?:after )?(?:you|{ME})\\b|\\bfootsteps {_}(?:behind (?:you|{ME})|getting closer)\\b|\\b(?:runs?|ran|comes?|coming|sprints?) after (?:you|{ME})\\b|\\bfollow(?:s|ed|ing) you (?:home|down|through|into)\\b|\\b(?:they are|he is|she is|it is) (?:gaining|closing in|right behind (?:you|us))\\b");
say('pursued', 0.7, "\\b(?:i will (?:find|catch|track|hunt) you|you can not (?:hide|outrun)|run all you (?:like|want)|(?:they|he|she|it) (?:is|are) (?:coming for|after|following) (?:us|you|me)|here they come)\\b", { raw: true });
add('outmatched', 0.7, "\\b(?:(?:twice|three times) (?:your|my) size|outnumber(?:s|ed)? (?:you|us)|(?:we|you) are (?:badly )?outnumbered|(?:there (?:is|are) )?only one of you|no match for|(?:\\d+|two|three|four|five|six|several) (?:armed )?(?:men|guards|soldiers|thugs|of them) {_}(?:surround|step|close|block|emerge|against you)\\w*)\\b", { raw: true });
add('has_upper_hand', 0.65, "\\b(?:(?:at your mercy)|(?:please )?(?:do not|not) (?:hurt|kill|shoot) me|i (?:surrender|yield|give up)|you (?:win(?<!well played, you win)|have (?:got )?me\\b)|i will do (?:anything|whatever you)|(?:drops?|falls?) to (?:my|his|her) knees {_}(?:please|beg)|beg(?:s|ging)? (?:you )?for (?:mercy|my life)|spare me)\\b", { raw: true });
add('dark_alone', 0.7, "\\b(?:lights? (?:go|goes|went|cut|flicker and die)(?: out)?\\b {_}(?:alone|dark)|lights? (?:go|goes|went) out|pitch(?:-| )?(?:black|dark)|alone in the (?:dark|night|woods|forest)|footsteps behind you|(?:completely|all|utterly) alone\\b|no one (?:is )?around for miles|plunged into darkness)\\b", { raw: true });

say('threatened', 0.65, "\\bone more (?:word|step|time|sound|peep|move)\\b.{0,50}\\b(?:you|your|i will)\\b|\\bi know where (?:you|your (?:\\w+ )?\\w+) (?:live|lives|sleep|sleeps|work|works|go|goes|is|are)\\b|\\byou (?:will|are going to) (?:be picking up|wish you (?:had|were)|never walk|not (?:live|walk|see tomorrow))", { raw: true });
act('weapon', 0.75, "\\b(?:barrel|sights?|scope|crosshairs|muzzle) {_}(?:at|on) you\\b|\\b(?:safety off|chambers? a round|racks? the slide|nocks? an arrow)\\b");
act('cornered', 0.7, "\\b(?:trapping|cornering|caging) you\\b|\\b(?:hand|arm|palm)s? (?:\\w+ ){0,3}?(?:on|against) the wall (?:beside|next to|by) your\\b|\\bcag(?:es|ed) you in\\b");
act('restrained', 0.75, "\\b(?:wrestl(?:es|ed)|tackl(?:es|ed)|haul(?:s|ed)|drag(?:s|ged)|forc(?:es|ed)|straddl(?:es|ed)) you\\b|\\b(?:sits?|kneels?|sat|knelt) on your (?:chest|back|arms|legs)\\b");
add('pursued', 0.7, "\\b(?:on (?:your|our) (?:trail|tail|heels|scent)|(?:is|are|been) (?:tracking|following) (?:you|us))\\b", { raw: true });

// ---------------------------------------------------------------- standing
add('humiliated', 0.7, "\\b(?:(?:the )?(?:whole |entire )?(?:class|room|crowd|office|table|hall|everyone|everybody) (?:\\w+ )?(?:howls?|erupts?|laughs?|snickers?|jeers?|points?)) {_}(?:as|when|while|at) (?:you|your)\\b");
say('criticised', 0.6, "\\byou (?:\\w+ed|forgot|broke|lost|burnt|left|did) (?:[\\w']+ ){0,4}?again\\b|\\bhow many times\\b", { raw: true });
say('accused', 0.65, "\\b(?:did (?:you not|not you)\\b|you (?:read|opened|touched|used|took|wore|deleted) my \\w+|why (?:do|are) you (?:smell|smelling|lying|hiding|sneaking)|why were you (?:in|at|with)|have you been (?:in my|lying|drinking|seeing))", { raw: true });
say('ordered', 0.6, "^(?:(?:now|and|hey|you|just) )?(?:take off|put (?:it|that|the|your|down)|go (?:and|to|get|wash|upstairs|away)|turn around|turn (?:it|that)|lie down|get on|show me your (?:hands|face)|hand (?:it|me|over)|hold (?:this|that|it)|close (?:the|your)|shut the|clean (?:the|your)|make (?:me|the)|pour (?:me|the)|finish your|apologi[sz]e)\\b(?![\\w ]{0,30}(?:please|if you))[\\w ,']{0,40}$");
say('controlled', 0.65, "\\byou (?:will|are going to) (?:wear|eat|stay|quit|marry|sleep|sit|do as|come home)\\b|\\bi (?:already )?(?:picked|chose|ordered) (?:it|that|one|them) (?:out )?for you\\b|\\bi picked it out\\b", { raw: true });
act('dismissed', 0.65, "\\b(?:(?:goes?|went|turns?|turned|returns?|returned) (?:right |straight )?back to (?:my|his|her|their) (?:\\w+ )?(?:book|phone|screen|work|paper|laptop|game|meal)|barely (?:glances?|looks?)|does not (?:bother to )?(?:answer|reply|respond))\\b", { raw: true });
add('teased', 0.55, "\\b(?:pok(?:es|ed) your (?:cheek|nose|side)|boops?|somebody is (?:grumpy|jealous|blushing|in a mood)|look who (?:is|finally))\\b", { raw: true });
add('watched', 0.65, "\\b(?:every (?:head|eye|face)|everyone|everybody) {_}(?:swivels?|turns?|snaps?) (?:to|toward|towards|on) you\\b");
say('rival', 0.55, "\\bi (?:asked \\w+ (?:out|to the)|am taking \\w+ to the)\\b|\\bi know you (?:liked|wanted|loved) (?:her|him)\\b", { raw: true });
add('humiliated', 0.85, "\\b(?:laugh(?:s|ed|ing)?|snicker(?:s|ed|ing)?|sneer(?:s|ed|ing)?|jeer(?:s|ed|ing)?) at you\\b|\\b(?:mock(?:s|ed|ing)?|ridicul(?:es|ed|ing)|humiliat(?:es|ed|ing)|belittl(?:es|ed|ing)|sham(?:es|ed|ing)) you\\b|\\bmak(?:es|ing) (?:fun|a fool) of you\\b|\\b(?:spits?|spat) (?:on|at) you\\b");
add('humiliated', 0.75, "\\byou(?: are|r)? (?:(?:such |just |so |totally |completely )?(?:a |an )?)(?:pathetic|worthless|useless|disgusting|joke|loser|idiot|moron|failure|nobody|freak|embarrassment|waste of (?:space|time)|stupid|dumb|ugly|fat|repulsive)\\b|\\b(?:look at (?:this|the) (?:idiot|loser|freak|moron)|you (?:pathetic|stupid|useless|worthless) \\w+|no(?:body| one) (?:likes|wants) you|you make me sick)\\b");
act('humiliated', 0.7, "\\b(?:reads?|shows?|plays?|posts?|shares?) your (?:\\w+ )?(?:diary|journal|letters?|messages|texts|photos?|pictures?|secret) {_}(?:aloud|to (?:the|everyone)|for everyone|online)\\b|\\bpoint(?:s|ing) (?:and laugh\\w*|at you as)\\b|\\b(?:pours?|dumps?) {_}(?:over|on) your head\\b");
say('criticised', 0.7, "\\byou (?:always|never) (?!said|knew|know|told|had|have to|need|were|are)\\w+|\\bit is (?:all )?your fault\\b|\\byou (?:messed|screwed|fucked) (?:it |this |everything )?up\\b|\\b(?:disappoint(?:ed|ing|ment)|not good enough|expected (?:better|more) (?:of|from) you|what were you thinking|what is wrong with you|can you not do anything|is that (?:really )?the best you|you should (?:have known|know) better|how many times (?:do i|have i))\\b", { raw: true });
say('criticised', 0.7, "\\b(?:this|that|your) (?:\\w+ )?(?:is |was )?(?:(?:so|really|honestly) )?(?:sloppy|garbage|trash|terrible|awful|rubbish|a mess|unacceptable|lazy|careless)\\b|\\byou (?:are|were) (?:so |being )?(?:careless|selfish|lazy|sloppy|childish|irresponsible|too slow)\\b|\\byou (?:ruined|ruin|broke) (?:everything|it|the whole)\\b");

say('accused', 0.75, "\\b(?:you (?:did this|did it|lied|stole|took (?:it|my|the)|knew|planned|set (?:me|us|this) up|were (?:there|with (?:him|her|them)))|admit it|confess|liar|it was you|do not (?:even )?(?:try to )?(?:deny|lie)|i know (?:what you (?:did|are)|it was you|you)|you have been (?:lying|cheating|stealing|sneaking)|explain (?:this|yourself)|care to explain)\\b", { raw: true });
say('accused', 0.7, "\\bwhose (?:\\w+ )?(?:lipstick|perfume|hair|earring|shirt|number|underwear|jacket|ring|cologne|phone|bra|sock)\\b|\\bwhy (?:is|are|was) (?:there )?{_}(?:missing|gone|in (?:my|your) (?:bag|car|pocket|bed|drawer))\\b|\\bwhere (?:is|did) (?:my|the) (?:money|cash|ring|necklace) (?:go)?\\b|\\bwho is (?:she|he) and why\\b|\\bhow did (?:this|her|his) \\w+ (?:get|end up) (?:here|in|on)\\b");

say('ordered', 0.65, "^(?:(?:now|and|hey|you|please do not|just) )?(?:sit(?: down)?|stand(?: up)?|shut (?:up|it|the)|stop (?:it|that|talking|crying|moving)|come here|come with me|give (?:me|it|that)(?! (?:a )?(?:sec|second|moment|minute|chance|hug|kiss))|get (?:me|out|in|down|up|over|back|off|on|away)|tell me the truth|leave(?: now| us)?|move|kneel|strip|look at me|answer me|answer the|bring me|fetch|go to your|do not (?:move|speak|touch|talk)|be quiet|quiet|hands (?:up|where)|step (?:out|back|away|aside)|drop (?:it|the)|open the door|wait here|stay (?:here|there|put)|eat|drink (?:it|this)|clean (?:this|that|it|up)|follow me|hurry up|hold still|pick (?:it|that) up|take (?:it|that) off)(?! (?:with (?:us|me)\\b|and i\\b|on\\b|me\\b(?<=touch me)))(?![\\w ]{0,20}(?:please|if you))\\b[\\w ,']{0,40}$");
say('ordered', 0.65, "\\b(?:i (?:order|command) you|do (?:as|what) (?:i say|i tell|you are told)|you will (?:do|obey)|that is an order|did i stutter|i said (?:sit|stand|get|shut|stop|come|move|leave|now))\\b", { raw: true });
say('controlled', 0.75, "\\byou (?:are|will) not (?:going|allowed|be going|leaving|wearing|seeing)\\b|\\b(?:i forbid|you can not (?:go|leave|see|wear|talk to)|where (?:were|have) you|who (?:were you|have you been) (?:with|texting|talking)|(?:give|hand|show) me your (?:phone|keys|passwords?|wallet|messages)|you do not need (?:them|friends|anyone|to work|him|her)|not without my (?:permission|say)|because i said so|i (?:will )?decide (?:what|who|when|where)|from now on you|when i say so|i have (?:already )?decided (?:for you|that you)|i already (?:cancelled|canceled) your)\\b", { raw: true });
act('controlled', 0.7, "\\b(?:takes?|took|snatch(?:es|ed)|confiscat(?:es|ed)|pockets?) your (?:phone|keys|passport|wallet|car keys|cards)\\b|\\b(?:checks?|scrolls? through|goes through|went through|reads?) (?:through )?your (?:phone|messages|texts|emails)\\b|\\btracking your\\b");

add('dismissed', 0.7, "\\b(?:ignor(?:es|ed|ing) (?:you|me not)|(?:talks?|speaks?|talking) (?:right )?over you|cuts? you off|interrupts? you|turns? (?:my|his|her|their) back (?:on|to) you|(?:does not|without) (?:even )?(?:look(?:ing)? up|acknowledg\\w+)|(?:shrugs?|brushes?|waves?) (?:you|it) (?:off|away)|rolls? (?:my|his|her|their) eyes|waves? a dismissive)\\b", { raw: true });
say('dismissed', 0.7, "^(?:(?:yeah,? )+tell someone who cares|tell it to someone|whatever(?! (?:happens|you (?:need|want|decide)|it takes))|nobody (?:asked|cares)|not now)\\b|\\b(?:calm down|you are (?:overreacting|being dramatic|imagining things)|not now\\b|i do not have time for (?:this|you)|who asked you|save it|nobody asked (?:you|for your)|you would not understand|the adults are talking)\\b", { raw: true });

add('teased', 0.65, "\\b(?:teas(?:e|es|ed|ing)|smirks? at you|grins? at you|winks? at you|sticks? (?:my|his|her) tongue out|ruffles? your hair|(?:just )?messing with you|pulling your leg)\\b");
say('teased', 0.55, "\\b(?:shorty|slowpoke|dork|nerd|silly(?: goose)?|sleepyhead|clumsy|goofball|aw(?:w)? (?:look who|is someone))\\b");

add('watched', 0.65, "\\b(?:star(?:es?|ed|ing)|gap(?:es|ing)|glar(?:es?|ed|ing)|gawk(?:s|ing)) (?:\\w+ )?at you\\b|\\b(?:watch(?:es|ed|ing) (?:you|your every)|turns? to (?:stare|look) at you|all eyes (?:are )?(?:on|turn to) you|(?:every(?:one|body)(?: is)?) (?:looking|staring|watching)(?: at you)?|eyes (?:never (?:leave|leaving)|follow(?:ing)?|fixed on|locked on) you|(?:does not|never) take[s]? (?:my|his|her) eyes off you|stud(?:ies|ying) (?:you|your face)|feel (?:someone|eyes) (?:watching|on) you)\\b", { raw: true });

add('authority', 0.65, "\\b(?:(?<!(?:told|called|call|tell) (?:the )?)police|officer(?! supplies)|sheriff|detective|the (?:warden|headmaster|principal|magistrate|king|queen|boss|commander|inspector|general)\\b(?! of the \\w+ team)|your (?:boss|majesty|highness|father|mother|dad|mom|teacher|master|supervisor|landlord|commanding officer)(?=(?:'s)? (?:walk|enter|step|is (?:here|at)|call|want|sent|appear|come|stand|look|arriv|storm|clear)))\\b");
add('authority', 0.6, "^(?:young (?:man|lady)|cadet|recruit|private|soldier)\\b|\\b(?:as your (?:boss|father|mother|commander|king|teacher)|my office[,.]? now|see me (?:in my office|after class))\\b");

add('rival', 0.7, "\\b(?:flirt(?:s|ed|ing)? with (?:your|him|her)|i (?:kissed|slept with|am seeing|am dating|took) your (?:girlfriend|boyfriend|wife|husband|crush|date)|(?:hired|found|chose|picked) (?:someone|somebody|him|her) (?:else )?(?:to (?:take over|replace)|instead of you)|replac(?:e|es|ed|ing) you\\b|better than you|(?:my|his|her) new (?:girlfriend|boyfriend|partner|favou?rite)|you have competition|(?:she|he) (?:is|will be) mine)\\b", { raw: true });

// ---------------------------------------------------------------- bond
add('rejected', 0.8, "\\bi (?:do not|no longer|never|did not ever) (?:love|loved|want|wanted|need|care about) (?:you(?! (?:\\w+ing|to|near|around)\\b)|this|us)\\b|\\b(?:(?:just|only) (?:want to )?(?:be|stay) friends|it is over between|we are (?:over|done|through|finished)|go away|leave me alone|i can not do this (?:anymore|with you)|do not (?:touch|call|text|contact) me|i never want to see you|get out of (?:my|here)|you (?:mean|are) nothing to me|break(?:ing)? up with you|i want a divorce|it is not going to work|(?:never should have|should never have|wish i (?:had )?never) (?:married|met|loved|kissed|trusted|had) you)\\b", { raw: true });
add('rejected', 0.75, "\\b(?:pulls?|pulled|jerks?|jerked|flinch(?:es|ed)) away(?: from you)?\\b|\\b(?:push(?:es|ed)?|shov(?:es|ed)) (?:you|your {BODY}) away\\b|\\b(?:slams?|shuts?) the door in your face\\b|\\bturns? (?:you )?down\\b|\\b(?:packed|packs) (?:up )?your (?:things|bags?|stuff|clothes|suitcase)\\b|\\byour (?:things|bags?|stuff|clothes|suitcase) (?:are|is) (?:packed|by the door|outside|on the (?:lawn|porch|curb))\\b");
add('rejected', 0.6, "\\b(?:sets?|puts?|places?|leaves?|left|slides?|drops?|takes? off|took off|slips? off|slipped off|hands? (?:you )?back|gives? (?:you )?back|returns?|throws?) (?:off )?(?:the|my|his|her|your) (?:wedding |engagement )?(?:ring|band)\\b");
add('abandoned', 0.8, "\\b(?:i am (?:leaving|moving out|not coming back)(?! (?:at|for|in (?:a|an|\\d|one|two|five|ten)|around|soon|early|with|to (?:get|go|meet))\\b)(?![\\w ]{0,30}with you)|never coming back|not coming back|i (?:can not|will not) stay|you will not see me again|this is goodbye|goodbye forever|i am done(?: with (?:you|us|this))?$|leav(?:es|ing) (?:you )?(?:behind|for good)|walks? out (?:on you|and does not)|drives? (?:off|away) without you|leaves? without (?:you|a word|saying)|(?:his|her|my) (?:side of the )?(?:closet|drawers?|wardrobe|room) is (?:empty|cleared)|abandon(?:s|ed|ing) you|my (?:flight|train|bus|ship) leaves|i am not (?:asking you to come|taking you with))\\b", { raw: true });
act('abandoned', 0.7, "\\b(?:walks?|walked|storms?|stormed|heads?|headed) out(?: (?:the|of) (?:door|room|house|your life))?(?= *(?:$|[.,!]))|\\b(?:picks? up|grabs?|zips?|takes?) (?:my|his|her) (?:suitcase|bags?) {_}(?:leave|leaves|walk|walks|go|goes)\\b|\\b(?:packed|packs) (?:up )?my (?:things|bags?|stuff|clothes|suitcase)\\b|\\b(?:slams?) the door (?:behind|on (?:my|his|her) way)\\b|\\bwalk(?:s|ed)? away from you\\b");
add('abandoned', 0.55, "\\b(?:packed|packs) (?:up )?your (?:things|bags?|stuff|clothes|suitcase)\\b|\\byour (?:things|bags?|stuff|suitcase) (?:are|is) (?:packed|by the door|outside)\\b|\\b(?:sets?|puts?|places?|leaves?|left|slides?|drops?|takes? off|hands? (?:you )?back|gives? (?:you )?back|returns?) (?:off )?(?:the|my|his|her|your) (?:wedding |engagement )?(?:ring|band)\\b");
add('betrayed', 0.8, "\\b(?:betray(?:s|ed|al)?|i (?:have )?(?:slept with|been sleeping with|been seeing|cheated on|lied to|been lying to|told (?:them|him|her|everyone) (?:everything|about|your)|sold you|been (?:working for|reporting to|spying)|used you)|(?:was|were) (?:lying|using you) (?:the )?(?:whole|all)|sold (?:you|{ME}) out|lied to (?:me|you)|(?<!(?:arm|arms|hand|hands|wrist|wrists) )behind (?:my|your) back|(?:he|she|they) (?:has been |have been )?(?:cheating|cheated) on you|it was all a lie|i (?:kissed|slept with) someone else|i (?:spent|gambled|gave) (?:it|the money|your \\w+) (?:all )?(?:with|on|to) (?:him|her)|i never (?:really )?loved you)\\b", { raw: true });

add('death', 0.7, "\\b(?:(?:he|she|they|your {KIN}|my {KIN}) (?:is|are|was) (?:dead|gone forever)|(?:(?:he|she|they|your {KIN}|my {KIN}) )(?:has |have )?(?:died|passed(?: away| on)?\\b(?! (?:the|his|her))|been killed|did not make it|did not survive)|passed away|funeral|(?:was|were|been|got) killed|at (?:his|her|their|your {KIN}'s) grave|(?:found|is) a (?:dead )?body|committed suicide|found (?:his|her|their) body|did not wake up|lost the baby|took (?:his|her) own life)\\b");
add('failure', 0.7, "\\b(?:you (?:failed|flunked|lost (?:the|your|it all|everything)|did not (?:pass|win|make (?:it|the)|get (?:in|the)))|i (?:failed|have failed|flunked)|we (?:have )?lost (?:the|our|everything)|you were (?:rejected|fired|cut from)|you are fired|too late to save|(?:it|everything) (?:is )?(?:ruined|lost))\\b");
add('money_fear', 0.7, "\\b(?:evict(?:s|ed|ion)?|foreclos\\w+|(?:we|you|i) (?:are|am) (?:broke|bankrupt)|bank (?:is taking|took|will take)|reposses\\w+|bankruptcy|overdue|debt collectors?|in debt|owe \\w+ (?:money|thousand|grand)|(?:can not|unable to) (?:pay|afford|make rent|cover)|rent is (?:due|late)|no (?:money|food) (?:left|for)|starving|lost (?:my|your|his|her) job|(?:account|card) (?:is |was )?(?:empty|declined|overdrawn))\\b", { raw: true });

// ---------------------------------------------------------------- good
say('praised', 0.7, "\\b(?:(?:so |really |very )?proud of you|well done|nice work|great (?:job|work)|good (?:job|work|girl|boy)|amazing|(?<!(?:film|movie|book|show|song|game|episode) (?:was|is) )brilliant|incredible|fantastic|impressive|i am impressed|you (?:did (?:it|great|well|so well|good)|were (?:great|amazing|wonderful|perfect|incredible)|are (?:amazing|wonderful|talented|so smart|brilliant|the best|good at this|beautiful|gorgeous|handsome)|look (?:beautiful|gorgeous|stunning|handsome|amazing|great)|nailed it)|thank you|thanks|i (?:really )?admire|better than (?:anyone|anybody) (?:could|else)|you handled (?:that|it) (?:so )?(?:well|perfectly|beautifully))\\b");
add('comforted', 0.75, "\\b(?:(?:it is|everything is going to be|it will be|you are going to be|you will be) (?:okay|ok|all right|alright|fine)(?= *(?:$|[.,!]))|you are safe|i am (?:right )?here(?= *(?:$|[.,!]))|i (?:have )?got you(?= *(?:$|[.,!]))|not your fault|none of (?:this|that|it) is your fault|take your time|(?:just )?breathe(?= *(?:$|[.,!]))|i (?:will not|would never|am not going to) (?:hurt|leave|judge) you|you are not alone|nothing (?:is going to|will) (?:hurt|happen to) you|shh+|there, there|i (?:will )?protect you)\\b", { raw: true });
act('comforted', 0.6, "\\b(?:rubs?|rubbed|pats?) (?:small circles on )?your back\\b|\\bwipes? (?:away )?your tears\\b");
act('held', 0.75, "\\b(?:hug(?:s|ged)? you|embrac(?:es|ed) you|cuddl(?:es|ed) (?:you|up to you)|kiss(?:es|ed)? (?:you|your \\w+)|nuzzl(?:es|ed)|pulls? you (?:close|into (?:my|his|her) (?:arms|chest|lap|embrace)|in for a)|wraps? (?:my|his|her) arms around you|holds? you(?: close| tight\\w*)?(?= *(?:$|[.,!]|and))|(?:takes?|took|holds?|held|squeezes?) your hand|(?:slips?|slides?) (?:my|his|her) hand into (?:yours|your)|(?:strokes?|stroked|caress(?:es|ed)?|cups?|cupped) your (?:hair|cheek|face|back)|brush(?:es|ed)? {_}(?:hair|strand|lock) {_}(?:from|off|behind) your|leans? (?:my|his|her) head on your|(?:laces?|laced|intertwines?|threads?) (?:my|his|her) fingers (?:through|with|in) (?:yours|your)|rocks? you)\\b");
act('helped', 0.65, "\\b(?:slid(?:es)?|push(?:es|ed)?|pass(?:es|ed)?|hand(?:s|ed)?|offer(?:s|ed)?) (?:\\w+ ){0,3}?(?:sandwich|soup|food|bread|plate|bowl|water|tea|coffee|blanket|coat|jacket|umbrella) (?:over )?to you\\b");
act('helped', 0.7, "\\b(?:(?:drapes?|draped|puts?|wraps?|wrapped|lays?|offers?|gives?|hands?) (?:you )?(?:my|his|her|a|an) (?:\\w+ )?(?:coat|jacket|blanket|cloak|sweater|scarf|umbrella|towel)|(?:sets?|puts?|places?|brings?|brought|hands?|offers?|passes) {_}(?:soup|food|bread|meal|plate|bowl|water|tea|coffee|medicine|sandwich) {_}(?:in front of you|to you|for you)|(?:brings?|brought|made|makes|cooked|saved) (?:you|some) (?:\\w+ )?(?:soup|food|bread|dinner|breakfast|water|tea|coffee|medicine|sandwich|plate)|bandag(?:es|ed|ing) your|(?:carries|carried) (?:your|you)|helps? (?:you )?(?:up|to your feet|with your)|(?:tends?|dresses) (?:to )?your wound)\\b");
say('helped', 0.7, "\\b(?:let me (?:help|carry|get that|handle|take care of)|i (?:will|can) help(?: you)?|i (?:brought|made|got) you|here, take (?:my|this)|you can (?:stay|sleep) (?:here|at mine)|i already (?:paid|took care of))\\b");
add('trusted', 0.7, "\\b(?:(?:i have )?never told (?:anyone|anybody|a soul)|i (?:trust|am trusting) you|between (?:us|you and me)|(?:our|a) secret|can you keep a secret|only you (?:know|can know)|you are the only one i (?:can )?(?:tell|trust)|i want you to (?:have|keep) (?:this|it)|promise (?:me )?you will not tell|(?:nobody|no one) else knows)\\b", { raw: true });
say('asked_open', 0.7, "\\b(?:how (?:are|do) you (?:really )?(?:feel(?:ing)?|holding)|how are you holding up|what happened to you|tell me (?:about (?:your|yourself)|what is on your mind)|are you (?:okay|ok|all right|alright)|what is (?:wrong|on your mind|bothering you)|(?:do you )?(?:want|need) to talk|you seem (?:upset|sad|quiet)|what (?:was|is) it like for you|talk to me|what (?:was|is) your (?:mother|mom|father|dad|childhood|family|home|life) like|do you (?:still )?miss (?:her|him|them|home))\\b", { raw: true });
add('apology', 0.75, "\\b(?:i am (?:so+ |really |truly |very )?sorry(?! (?:for your loss|to hear|but you))|i apologi[sz]e|(?:please )?forgive me|my (?:fault|mistake|bad)|i was (?:so )?wrong|i should not have (?:said|done)|i was (?:out of line|an ass|a jerk|unfair to you))\\b|^(?:so )?sorry\\b", { raw: true });
add('loved', 0.8, "\\bi (?:really |still |do |always have )?(?:love|adore|want|need|miss|missed|cherish) you(?! (?:to (?!stay|be)\\w+|guys|all))\\b|\\b(?:you (?:are|mean) (?:everything|the world) to me|stay with me|be with me|marry me|please (?:stay|do not (?:go|leave))|i can not (?:live )?(?:lose|without) you|i am in love with you|(?:best|most important) (?:thing|person) (?:that (?:has )?ever happened to|in) (?:me|my life))\\b");
add('desire', 0.7, "\\b(?:flirt(?:s|ed|ing)? with you|leans? (?:in )?(?:close|closer)\\b {_}(?:lips|mouth|breath|whisper)|(?:eyes?|gaze) {_}(?:drop(?:s|ping)?|lingers?|linger(?:ing)?|fall(?:s|ing)?|drift(?:s|ing)?) {_}(?:your (?:lips|mouth)|on you)|bit(?:es|ing) (?:my|his|her) (?:lower )?lip|looks? you up and down|(?:kiss|taste) your (?:neck|lips)|(?:i have been|keep) thinking about (?:you|your)|come to bed|you are (?:so )?(?:hot|sexy|irresistible))\\b");
add('included', 0.75, "\\b(?:(?:come )?(?:join|sit with) (?:us|me and)|come (?:\\w+ )?with us|one of us|you belong|save[ds]? you a (?:seat|spot|place)|welcome to (?:the|our)|you are (?:invited|part of (?:the|our))|we want you (?:with us|on)|there is (?:room|a seat) for you|pulls? (?:up|out) a (?:chair|seat) for you)\\b", { raw: true });
add('won', 0.75, "\\b(?:(?:you|we) (?:actually |really |finally )?(?:won\\b|did it|made it|passed|got (?:in|the (?:job|part|role)))|(?:it|that) (?:actually |finally )?worked\\b|you (?:have been|were|are) (?:accepted|promoted|chosen|hired)|victory is|you are the winner|(?:crowd|everyone) (?:cheers|chants) your)\\b");
add('play', 0.6, "\\b(?:(?:laugh(?:s|ing)?|giggl(?:es|ing)|snort(?:s|ing))(?! at (?:you|her|him))|(?:ha){2,}|hehe+|lol|just (?:kidding|joking)|(?:tickles?|splashes?) you|pillow (?:at you|fight)|tag, you)\\b");

// ---------------------------------------------------------------- calls to act
add('other_hurt', 0.7, "\\b(?:help (?:me|him|her|us)(?= *(?:$|[.,!]))|please,? somebody|somebody (?:help|please)|(?:scream(?:s|ing)?|cr(?:y|ies|ying)) for help|sob(?:s|bing)?\\b|bursts? into tears|(?:i am|he is|she is) (?:crying|in trouble|trapped|drowning)|cries? (?:softly|quietly|into)|tears (?:stream|roll|run) down (?:my|his|her) (?:face|cheeks?))\\b", { raw: true });
act('other_hurt', 0.7, "\\b(?:slap(?:s|ped)?|punch(?:es|ed)?|kick(?:s|ed)?|hits?|beats?|whips?|whipped|chok(?:es|ed)|stab(?:s|bed)?|strikes?|struck|shov(?:es|ed)|drags?|dragged) {SB}(?! (?:a|an|the) (?:drink|message))\\b");
add('injustice', 0.7, "\\b(?:(?:it|that|this) is (?:not |so |completely )?(?:unfair|not fair)|not fair\\b|unfair\\b|did nothing wrong|(?:is|was) innocent|they can not do (?:that|this)|(?:punish|hang|execut|arrest|sentenc)\\w+ (?:him|her|them) for (?:nothing|something (?:he|she|they) did not))\\b", { raw: true });
add('own_wrong', 0.75, "\\b(?:you (?:really )?(?:hurt|broke|scared|abandoned|betrayed|left) (?:me|him|her|my \\w+)|because of you|(?:look )?what you (?:did|have done)|how could you|you did (?:this|that) to (?:me|him|her|us)|(?:this|that) is what you did)\\b", { raw: true });
say('challenged', 0.7, "\\b(?:i dare you|bet you(?: can not| will not)?|prove it|can you (?:fix|solve|beat|guess|figure|handle)|i challenge|race you|think you can (?:beat|handle|take|do)|you (?:would not|do not have the guts to) dare|let us see (?:if you|what you)|try (?:and|to) (?:beat|stop) me|solve (?:this|the))\\b", { raw: true });
add('novel', 0.65, "\\b(?:(?:i have |you have )?never (?:seen|heard) (?:anything|one|something) like|what (?:on earth )?is (?:that|this)(?: thing)?(?= *(?:$|[?!.]))|what is it\\?|(?:secret|hidden) (?:door|room|passage|chamber|map|compartment|staircase)|(?:strange|mysterious|glowing|ancient|unknown) (?:\\w+ )?(?:light|object|symbols?|sound|creature|box|artifact|map|book|key|machine|portal)|nobody has (?:ever )?(?:seen|opened|been))\\b", { raw: true });
add('tempted', 0.7, "\\b(?:(?:nobody|no one) (?:will |would |has to |needs to |ever has to )?(?:know|find out)|just (?:this )?once\\b|(?:just )?one (?:drink|hit|puff|night|bite|little)\\b|go on, (?:take|have)|all you have to do is (?:look|forget|say|sign|keep)|(?:what|it) (?:they|she|he) (?:does not|do not) know|(?:envelope|stack|wad) of (?:cash|money) {_}(?:across|toward|to you))\\b", { raw: true });
add('relied_on', 0.75, "\\b(?:(?:counting|depending|relying) on you|(?:we|i) (?:need|depend on|count on) you to|we need you(?= *(?:$|[.,!]))|you are (?:the|our|my) (?:only|last) (?:one|hope|chance)|only you can|can you (?:take care of|look after|watch over)|it is (?:all )?up to you|do not let (?:us|me) down|i am leaving you in charge)\\b", { raw: true });
add('drunk', 0.7, "\\b(?:drunk(?:en|enly)?|slur(?:s|red|ring)?\\b|stagger(?:s|ed|ing)?|reek(?:s|ing|ed)? of (?:\\w+ )?(?:whisky|whiskey|beer|alcohol|booze|liquor|wine|vodka)|(?:wasted|plastered|hammered)(?= *(?:$|[.,!]))|smells? of (?:whisky|whiskey|beer|booze|liquor|vodka))\\b");

// ---------------------------------------------------------------- wider families
add('injury', 0.65, "\\b(?:limp(?:s|ing)?\\b|soaked (?:in )?(?:red|crimson)|bruis(?:ed|es|ing)|swollen|burnt? (?:hand|arm|skin)|sprained|stitches|fever|(?:can not|barely) (?:stand|breathe|walk))\\b");
add('raised_voice', 0.65, "\\bvoice (?:\\w+ )?(?:explodes|echoes off|shakes the|goes (?:up|loud))\\b|\\bat the top of (?:my|his|her) (?:voice|lungs)\\b|\\b(?:slams?|bangs?) (?:my|his|her) (?:fist|hand) on the\\b");
add('pursued', 0.65, "\\b(?:something|someone|somebody) (?:is )?(?:following|hunting|watching and following) (?:us|you|me)\\b", { raw: true });
say('threatened', 0.65, "\\b(?:see what happens(?: to you)?\\b(?<!(?:let us|and we will) see what happens)|you (?:do not|will not) want (?:me to|to see)|(?:keep|carry on) \\w+ing and\\b.{0,30}\\b(?:you|i will))", { raw: true });
say('humiliated', 0.65, "\\b(?:no(?:body| one) (?:would|could|will) (?:ever )?(?:want|love|marry|hire|believe) (?:someone like |a \\w+ like )?you|you (?:clown|pig|rat|trash|scum))\\b", { raw: true });
say('criticised', 0.55, "\\b(?:is this (?:supposed|meant) to be|(?:you )?call(?:ed)? (?:this|that) \\w+\\?|you (?:should not have|could have at least|forgot to|never even)|why can not you (?:just )?)", { raw: true });
say('ordered', 0.6, "^(?:on your (?:feet|knees)|hands (?:on|behind)|eyes (?:on|front)|out\\b|in the car|to your room|not another)\\b");
say('controlled', 0.65, "\\b(?:i (?:have )?(?:taken|hidden|locked away|deleted|cancelled) your|you are (?:staying|coming|quitting|going) (?:in|home|with me)\\b)", { raw: true });
act('dismissed', 0.6, "\\b(?:yawns?|checks (?:my|his|her) (?:watch|phone|nails)|puts (?:in )?(?:my|his|her) (?:earbuds|headphones))\\b {_}(?:while|as) you\\b");
say('teased', 0.5, "\\b(?:are you blushing|somebody has a crush|cute when you)\\b", { raw: true });
add('watched', 0.6, "\\b(?:(?:can not|does not) stop (?:looking|staring) at you|keeps? (?:looking|glancing|staring) (?:over )?at you)\\b", { raw: true });
add('abandoned', 0.65, "\\b(?:(?:her|his|their) (?:clothes|things|stuff|bags?|suitcase) (?:are|is) gone|(?:left|leaves) (?:her|his) keys|moved out)\\b");
say('betrayed', 0.75, "\\bit was me who (?:told|sold|gave|took|called|reported)\\b", { raw: true });
add('failure', 0.6, "\\b(?:gave (?:the|your) (?:job|part|place|spot|promotion) to (?:someone|somebody) else|you did not (?:get|qualify))\\b");
say('money_fear', 0.55, "\\b(?:(?:we|i) (?:only )?have (?:\\w+ )?(?:dollars?|pounds?|euros?|coins?|rupees?) (?:left|until|to last)|how are we going to (?:pay|eat|live))\\b", { raw: true });
say('praised', 0.55, "\\b(?:no(?:body| one) \\w+s (?:it )?like you(?: do)?|you are (?:so )?good at|i could not have done (?:it|that))\\b", { raw: true });
add('comforted', 0.65, "\\b(?:i am not going anywhere|you can (?:cry|let it out|rest now)|it can not hurt you|i will stay (?:with you|right here|until))\\b", { raw: true });
add('held', 0.65, "\\b(?:(?:rests?|presses?|touches?) my forehead (?:against|to) yours|(?:curls?|snuggles?|leans?) (?:up )?(?:against|into) (?:you|your (?:side|chest|shoulder))|pulls? you onto (?:my|his|her) lap)\\b");
act('helped', 0.6, "\\b(?:ties?|fix(?:es)?|mends?|cleans?|washes|carries|packs|makes) (?:\\w+ ){0,3}?for you\\b");
say('trusted', 0.6, "\\b(?:you are the first (?:person )?(?:to (?:hear|know|see)|i have told)|i have not told (?:anyone|anybody))\\b", { raw: true });
say('asked_open', 0.55, "\\b(?:where did you grow up|what are you (?:thinking|afraid of|scared of)|what do you dream|tell me something about you)\\b", { raw: true });
say('apology', 0.6, "\\b(?:you can forgive|i owe you an apology|i did not mean (?:it|to|what))\\b", { raw: true });
say('loved', 0.65, "\\b(?:(?:can not|could not) (?:imagine|picture) (?:my )?life without you|i (?:adore|cherish) (?:you|everything about you)|you are my (?:home|everything|world))\\b", { raw: true });
act('desire', 0.65, "\\b(?:traces?|bites?|sucks?|brushes?) (?:my (?:lips|thumb) (?:over|along|against) )?your (?:lower |bottom )?lip\\b");
say('included', 0.55, "\\b(?:we saved you|you are (?:family|coming with us)|family (?:gets|eats)|there is always a place for you)\\b", { raw: true });
add('won', 0.55, "\\b(?:first place(?= *(?:$|[!.,]))|you (?:came|placed) first|champions?!)", { raw: true });
act('other_hurt', 0.65, "\\b(?:kicks?|beats?|hits?|whips?) (?:the|a) (?:\\w+ )?(?:dog|cat|horse|child|kid|boy|girl|beggar|prisoner)\\b");
say('own_wrong', 0.55, "\\bi (?:waited|called|texted|cried) (?:\\w+ ){0,5}?(?:for you|because of you)\\b", { raw: true });
say('challenged', 0.55, "\\b(?:(?:ten|five|\\d+) (?:\\w+ )?says you|first one to \\w+ (?:wins|to))\\b", { raw: true });
add('novel', 0.55, "\\b(?:should not (?:exist|be possible)|impossible\\.\\.|no one can explain)\\b", { raw: true });
add('tempted', 0.6, "\\b(?:(?:she|he|they) (?:never )?(?:has|have|needs?) to (?:find out|know)|what happens here stays)\\b", { raw: true });
say('relied_on', 0.6, "\\b(?:without you (?:this|we|it|i)\\b.{0,30}\\b(?:falls|fail|can not|lost)|we are lost without you)\\b", { raw: true });
say('accused', 0.6, "\\byou (?:told (?:her|him|them)|took it|saw (?:her|him)),? did (?:you not|not you)\\b", { raw: true });
say('rival', 0.55, "\\b(?:taking (?:her|him) (?:to|out|away)\\b.{0,30}\\bwithout you)\\b", { raw: true });

// ---------------------------------------------------------------- word families
// Phrases only catch what was foreseen; these cross whole families with who receives them.
const V = (stems: string) => `(?:${stems})(?:s|es|d|ed|ped|ted|bed|ged|med|ned|ing)?`;
const BLOW = V('slap|punch|kick|hit|smack|whip|beat|stomp|shove|elbow|knee|headbutt|choke|strangle|stab|bite|claw|whack|thump|swat|bash|batter|pummel|slash|cut|crack|ram|smash|slam|strike|struck|sweep|swept|break|broke|snap|split|bust|burn|scald|twist|wrench|crush|stamp|drive|drove|jam|yank|rip|tear|tore|gouge|pound|sock|deck|wallop|flog|lash|club|brain|kneecap|hurl|throw|threw|fling|flung|toss');
const GRIP = V('grab|grip|seize|clamp|clutch|clasp|catch|caught|pin|hold|held|squeeze|clench|fist|drag|haul|wrap|close|lock|fasten|clap|cover|press');
const SOFT = V('stroke|caress|kiss|nuzzle|trace|graze|brush|smooth|tuck|cradle|cup|nestle|massage|rub|pet|tickle|peck');
const PART = '(?:(?:[\\w\'-]+ ){0,2}?)';
act('struck', 0.65, `\\b${BLOW} (?:[\\w'-]+ ){0,4}?your ${PART}{BODY}\\b(?! (?:of|on) )`);
act('restrained', 0.65, `\\b${GRIP} (?:(?:a|an|my|his|her|their|one|both|the) (?:[\\w'-]+ )?(?:hand|hands|arm|arms|fingers|fist|palm) (?:over|around|round|across|on) )?your ${PART}(?:mouth|throat|neck|wrists?|arms?|ankles?|hair|collar)\\b`);
act('held', 0.6, `\\b${SOFT} (?:[\\w'-]+ ){0,3}?your ${PART}{BODY}\\b|\\b${SOFT} you\\b|\\btucks? you\\b`);

const INSULT = '(?:idiot|moron|imbecile|fool|clown|joke|loser|failure|disgrace|embarrassment|nobody|nothing|freak|coward|pig|rat|trash|scum|brat|whore|slut|bitch|bastard|brick|child|baby|burden|mistake|pathetic|worthless|useless|stupid|dumb|ugly|disgusting|repulsive|hopeless|brainless|spineless|incompetent|braindead|hideous|revolting)';
say('humiliated', 0.6, `\\byou(?: are| look| sound| smell)? (?:(?:a|an|the|such|so|just|really|totally|absolute|complete|total|utter|little|filthy|big|fucking) ){0,3}${INSULT}\\b(?! (?:at|about|to|with) )|\\byou have (?:the )?(?:\\w+ ){0,3}?of (?:a|an) (?:\\w+ )?(?:brick|child|goldfish|rock|pig|toddler|worm|slug)\\b`);

const GOOD = '(?:brave|bravest|kind|kindest|smart|smartest|clever|cleverest|strong|strongest|talented|gifted|wonderful|amazing|brilliant|incredible|perfect|beautiful|gorgeous|handsome|sweet|sweetest|best|finest|greatest|remarkable|extraordinary|magnificent|superb|excellent|impressive|loyal|generous|fearless|genius|hero|legend)';
say('praised', 0.6, `\\b(?:you(?: are| were| look| looked| sound)|that was|that is|your \\w+ (?:is|was|looks?)) (?:(?:the|a|an|so|such|really|truly|very|absolutely|simply|honestly|most) ){0,3}${GOOD}\\b(?! (?:idiot|fool|mess))`);
say('criticised', 0.55, "\\b(?:(?:second|third|fourth|fifth) (?:mistake|time)|you (?:got (?:it|that|this) wrong|missed (?:the|a|it)|were late|are late)|you(?: are|r work is)? (?:late|wrong|sloppy|lazy) again\\b|that (?:is|was) (?:completely |totally )?wrong\\b)", { raw: true });
say('apology', 0.65, "\\b(?:(?:unforgivable|wrong|awful|cruel|unfair|stupid|selfish|horrible) of me|i (?:hurt|failed|let) you(?: down)?\\b|i take (?:it|that) back)\\b", { raw: true });
say('comforted', 0.65, "\\b(?:none of (?:this|that|it) (?:is|was) (?:on you|your (?:fault|doing))|you did nothing wrong|it is (?:over|gone) now|you are (?:home|okay) now|nobody (?:is going to|will) (?:hurt|touch) you)\\b", { raw: true });
say('rejected', 0.65, "\\b(?:see(?:ing)? other people|i need (?:some )?space|we (?:should|need to) (?:stop|end) (?:this|seeing)|i can not be with you)\\b", { raw: true });
add('death', 0.65, "\\b(?:could not save (?:him|her|them)|did not survive|we lost (?:him|her)|(?:is|was) gone\\b(?<=(?:mother|father|mom|dad|grandma|grandpa) (?:is|was) gone))\\b", { raw: true });
say('loved', 0.6, "\\b(?:i (?:choose|chose|pick|picked) you\\b(?! (?:to|for|up))|you are (?:the one|mine|all i (?:want|need|have)))\\b", { raw: true });
say('asked_open', 0.6, "\\b(?:are you (?:sleeping|eating|doing|feeling|coping|holding up)\\b|how have you (?:been|been sleeping)|how did (?:that|it) (?:make you )?feel)\\b", { raw: true });
add('included', 0.55, "\\b(?:pull up a (?:chair|stool|seat)|grab a (?:chair|stool|seat|glass) and|make room for (?:you|them)|plenty of room)\\b", { raw: true });
add('injury', 0.6, "\\b(?:(?:wipes?|wiping|spits?|coughs? up|tastes?) (?:\\w+ ){0,2}?blood|spits? out (?:a )?(?:tooth|teeth))\\b");
add('abandoned', 0.55, "\\b(?:without (?:looking|glancing) back|(?:boards?|boarded) (?:the|a) (?:train|plane|bus|ship))\\b");
say('controlled', 0.65, "\\b(?:i do not want you (?:\\w+ing|to (?:see|go|wear|talk|work))|you are not to\\b)", { raw: true });
act('cornered', 0.6, "\\b(?:steps?|stands?|plants? (?:myself|himself|herself)|moves?) (?:\\w+ )?(?:in front of|across) the (?:door|doorway|exit|stairs)\\b");

// A bare command: a verb at the head of a short line of speech, with no "please" about it.
// Only verbs that are rarely an invitation or a favour: "open the map" and "sleep well" are not orders.
const IMPERATIVE = '(?:drive|sit|stand|kneel|crawl|beg|strip|undress|halt|freeze|march|dig|answer|speak|repeat|apologi[sz]e|explain)';
say('ordered', 0.55, `^(?:(?:now|and|then|so|you|just),? )?${IMPERATIVE}(?!ing|s\\b)(?: (?!please|if|with (?:us|me)\\b|on,)[\\w']+){0,4}(?:, now)?$`);

// ---------------------------------------------------------------- ideas in any order
// The last net, for sentences no pattern knew: two ideas meeting in one sentence,
// however they are put together. Weaker than a pattern, and never a blow or a weapon.

const IDEAS: Record<string, string> = {
  you: 'you your yours yourself',
  me: 'i me my mine we us our',
  kin: 'mother mom mum father dad brother sister son daughter wife husband grandma grandpa grandfather grandmother uncle aunt friend baby child he she they',
  flaw: 'idiot moron imbecile fool clown joke loser failure disgrace embarrassment nobody freak coward pig rat trash scum brat burden pathetic worthless useless stupid dumb ugly disgusting repulsive hopeless brainless spineless incompetent hideous revolting liability waste pitiful laughable ashamed shameful insignificant inferior weakling simpleton dunce halfwit nitwit',
  botch: 'mistake wrong sloppy careless lazy messy mess late forgot forgotten ruined botched fumbled bungled manage managed bother bothered slow poor worse worst disappointing unacceptable half-baked',
  fine: 'brave bravest kind kindest smart smartest clever talented gifted wonderful amazing brilliant incredible perfect beautiful gorgeous handsome finest remarkable extraordinary magnificent superb excellent impressive impressed admire admired proud stunning outstanding flawless',
  fond: 'love loved adore adored cherish cherished treasure darling sweetheart',
  regret: 'sorry apologize apologise apology forgive forgiveness regret ashamed unforgivable',
  asks: 'why what how where who when did do are were have is can would',
  inner: 'feel feeling felt afraid scared fear worry worried dream miss remember childhood growing family past upset hurting happy sad lonely thinking',
  suspect: 'lie lying lied cheat cheating steal stole stolen take took taken hide hiding hid vanish vanished missing disappeared sneak sneaking snoop delete deleted secretly',
  leave: 'leave leaving left depart departing goodbye farewell moving gone',
  final: 'forever never goodbye farewell back anymore good',
  ending: 'over finished done end ending divorce separate apart space',
  bond: 'us together relationship marriage engagement wedding',
  dead: 'dead died dies dying killed perished drowned deceased funeral buried',
  lack: 'no none out gone lost cannot without empty last',
  means: 'money cash rent food bread power electricity heat savings wages salary job bill bills debt loan mortgage',
  give: 'brought bring saved save made make cooked fetched got bought packed warmed kept poured',
  useful: 'dinner supper lunch breakfast food soup bread tea coffee water medicine blanket coat jacket bed room seat plate towel socks gloves umbrella',
  gaze: 'look looks looking stare stares staring watch watches watching eye eyes gaze glance glances',
  crowd: 'everyone everybody crowd room guests people class table hall all whole silent silence',
  harm: 'hurt kill break cut burn bury gut skin strangle drown ruin destroy bleed suffer pay regret',
  will: 'will shall going',
  want: 'counting depend depending rely relying trusting',
  join: 'join sit come stay eat drink dance celebrate play',
  victory: 'won win winner champion accepted promoted hired qualified succeeded',
  care: 'safe protect protected okay alright here calm rest breathe',
  flee: 'run running hide hurry flee escape',
  chase: 'behind coming following chasing closer hunting tracking found',
};

/** [ideas that must all be present, cue, only in speech, negation is part of the meaning]. */
const PAIRS: [string, string, boolean?, boolean?][] = [
  ['you flaw', 'humiliated', true, true], ['you botch', 'criticised', true, true], ['you fine', 'praised', true],
  ['me fond you', 'loved', true, true], ['me regret', 'apology', true, true], ['asks you inner', 'asked_open', true, true],
  ['asks you suspect', 'accused', true, true], ['me leave final', 'abandoned', true, true], ['bond ending', 'rejected', true, true],
  ['kin dead', 'death', false, true], ['lack means', 'money_fear', false, true], ['give useful you', 'helped', false, true],
  ['gaze crowd you', 'watched'], ['me will harm you', 'threatened', true, true], ['me want you', 'relied_on', true],
  ['you join me', 'included', true], ['you victory', 'won'], ['you care', 'comforted', true, true], ['chase flee', 'pursued', false, true],
];

const IDEA_OF = new Map<string, string[]>();
for (const [idea, list] of Object.entries(IDEAS)) for (const w of list.split(' ')) IDEA_OF.set(w, [...(IDEA_OF.get(w) ?? []), idea]);
const PAIRS_NEEDING = PAIRS.map(([need, id, speech, raw]) => ({ need: need.split(' '), id, speech, raw }));
/** Words that make a line a favour or small talk, not an event. */
const POLITE = /\b(?:please|love (?:to|the|this|that|how)|feel like|thank you for (?:coming|calling)|could you|can you|would you|if you (?:like|want))\b/;

function ideas(x: Sentence, found: Map<string, number>) {
  const has = new Set<string>();
  for (const w of x.text.match(/[a-z][a-z-]*/g) ?? []) {
    for (const idea of IDEA_OF.get(w) ?? (w.endsWith('s') ? IDEA_OF.get(w.slice(0, -1)) : undefined) ?? []) has.add(idea);
  }
  if (has.size < 2 || x.past || POLITE.test(x.text)) return;
  const unsure = DENIED.test(x.text) || SUPPOSED.test(x.text);
  for (const p of PAIRS_NEEDING) {
    if (p.speech && x.kind === 'act') continue;
    if (unsure && !p.raw) continue;
    if (p.need.every((n) => has.has(n))) found.set(p.id, Math.max(0.45, found.get(p.id) ?? 0));
  }
}

// ---------------------------------------------------------------- reading

const FIXES: [RegExp, string][] = [
  [/[‘’´`]/g, "'"], [/[“”„«»]/g, '"'], [/…/g, '. '], [/[—–]/g, ', '],
];
const WORDS: [RegExp, string][] = [
  [/\bwon't\b|\bwont\b/g, 'will not'], [/\bcan't\b|\bcant\b|\bcannot\b/g, 'can not'], [/\bain't\b/g, 'is not'],
  [/n't\b/g, ' not'], [/\b(do|does|did|is|was|are|should|would|could)nt\b/g, '$1 not'],
  [/\bim\b/g, 'i am'], [/\bive\b/g, 'i have'], [/\bthats\b/g, 'that is'], [/\bwhats\b/g, 'what is'], [/\b(he|she)s\b/g, '$1 is'], [/\btheyre\b/g, 'they are'],
  [/\byoull\b/g, 'you will'], [/\byouve\b/g, 'you have'], [/\b(have|has)nt\b/g, '$1 not'],
  [/\b(mother|mom|mum|father|dad|brother|sister|son|daughter|wife|husband|grandma|grandpa)'s (?=dead|gone|dying)/g, '$1 is '],
  [/'re\b/g, ' are'], [/'m\b/g, ' am'], [/'ve\b/g, ' have'], [/'ll\b/g, ' will'], [/'d\b/g, ' would'],
  [/\b(it|that|what|he|she|there|who|here|where)'s\b/g, '$1 is'], [/\blet's\b/g, 'let us'],
  [/\byoure\b|\bur a\b/g, 'you are'], [/\bur\b/g, 'your'], [/\bu\b/g, 'you'], [/\bya\b/g, 'you'],
  [/\bgonna\b|\bgunna\b|\bfinna\b/g, 'going to'], [/\bwanna\b/g, 'want to'], [/\bgotta\b/g, 'have to'], [/\bimma\b/g, 'i am going to'],
  [/\bluv\b/g, 'love'], [/\b(\w+)in'(?![a-z])/g, '$1ing'],
];
const normalise = (s: string) => {
  let t = s.toLowerCase();
  for (const [re, to] of WORDS) t = t.replace(re, to);
  return t.replace(/[^\S\n]+/g, ' ');
};

interface Part { kind: Channel | 'any'; text: string }

/** Quotes mark speech; failing that, asterisks mark action; failing both, a line could be either. */
function parts(text: string): Part[] {
  const quoted = text.includes('"');
  if (!quoted && !text.includes('*')) return [{ kind: 'any', text }];
  const split = text.split(quoted ? '"' : '*');
  return split.map((t, i): Part => ({ kind: (i % 2 === 1) === quoted ? 'say' : 'act', text: quoted ? t.replace(/\*/g, '. ') : t }));
}

/** Cards written as "him" or "her": only the sender's own acts, and only where nobody is ever "you". */
function addressed(sentence: string): string {
  if (!/^\W*(?:i|my) /.test(sentence)) return sentence;
  return sentence
    .replace(/\b(?:his|her) (?=(?:\w+ )?(?:face|cheek|jaw|head|hair|neck|throat|arms?|wrists?|hands?|shoulders?|waist|chest|stomach|ribs|back|legs?|thighs?|chin|lips|forehead|collar|phone|things|bags)\b)/g, 'your ')
    .replace(/\b(?:him|her)\b/g, 'you');
}

/** The clause leading up to a match, where "not", "if" and "you" change what it means. */
const lead = (s: string, at: number) => {
  const before = s.slice(Math.max(0, at - 60), at);
  return before.slice(Math.max(before.lastIndexOf(','), before.lastIndexOf(':'), before.lastIndexOf(' but ')) + 1);
};
const DENIED = /\b(?:not|never|no one|nobody|without|stopped|instead of|refused to|tried not)\b/;
const SUPPOSED = /\b(?:if|would|could|might|imagine|pretend|what if|wish|should|in case|unless|as though|like (?:you|he|she|i) (?:were|was))\b/;
const ELSEWHEN = /\b(?:used to|when i was|years? ago|last (?:year|month|summer)|back (?:then|when|in)|as a (?:child|kid)|dream(?:ed|t)?|nightmare|in the (?:movie|film|book|story|show|game))\b/;
/** A blow still to come is a threat, not a blow. */
const TO_COME = /\b(?:will|going to|about to|want(?:s|ed)? to|let me|ready to|almost|nearly)\b/;
/** "You grab your coat" is their own doing, not something done to them. */
const OWN_DOING = /\byou (?:\w+ly |just |then |can |will |to )?$/;
const PHYSICAL = new Set(['struck', 'restrained', 'weapon', 'cornered', 'touched', 'held']);

interface Sentence { text: string; kind: Part['kind']; start: number; past: boolean }

/** Sentences sit one to a line, so each rule runs once and anchors still mean the sentence. */
function read(sentences: Sentence[], found: Map<string, number>) {
  const lines = sentences.map((x) => x.text).join('\n');
  const known = new Set<Sentence>();
  for (const r of rules) {
    r.re.lastIndex = 0;
    let i = 0;
    for (let m = r.re.exec(lines); m; m = r.re.exec(lines)) {
      while (i + 1 < sentences.length && sentences[i + 1].start <= m.index) i++;
      const x = sentences[i];
      // One say per sentence: carry on from the next.
      r.re.lastIndex = x.start + x.text.length + 1;
      if (r.in && x.kind !== 'any' && r.in !== x.kind) continue;
      if (!r.raw) {
        const before = lead(x.text, m.index - x.start);
        if (x.past || DENIED.test(before) || (!r.cond && SUPPOSED.test(before))) continue;
        if (PHYSICAL.has(r.ids[0]) && (OWN_DOING.test(before) || TO_COME.test(before))) continue;
      }
      known.add(x);
      for (const id of r.ids) found.set(id, 1 - (1 - (found.get(id) ?? 0)) * (1 - r.w));
    }
  }
  for (const x of sentences) if (!known.has(x)) ideas(x, found);
}

/** Praise said through the teeth. */
const SOUR = /\b(?:(?:oh,? |wow,? )(?:great|brilliant|nice|good|well done|thanks|amazing)\b[^"]{0,60}\b(?:genius|idiot|now|broke|ruined|fire|useless)|(?:great|good|nice|brilliant) (?:job|work|going),? (?:genius|idiot|einstein|moron)|thanks a (?:lot|bunch)|just (?:brilliant|great|perfect|wonderful)\b[^"]{0,40}\byou\b|thanks for (?:nothing|ruining)|well done,? (?:genius|idiot)|really helpful\b|as if you (?:could|would)|slow clap|sarcastic\w*)/;

/** What the sentences mean together. */
function settle(whole: string, found: Map<string, number>) {
  const drop = (...ids: string[]) => ids.forEach((id) => found.delete(id));
  if (SOUR.test(whole)) { drop('praised'); found.set('criticised', Math.max(0.6, found.get('criticised') ?? 0)); }
  if (found.has('humiliated')) drop('play', 'praised');
  if (found.has('struck') || found.has('restrained') || found.has('weapon')) drop('held', 'touched', 'teased');
  if (found.has('held') || found.has('teased') || found.has('comforted')) drop('touched');
  if (found.has('rejected')) drop('held', 'loved');
  if (found.has('betrayed')) drop('loved');
  if (found.has('cornered') && !/\b(?:slap|punch|kick|fist|strike|hit you)/.test(whole)) drop('struck');
  if (found.has('teased') && found.has('play')) drop('struck');
  // Condolence, not contrition.
  if (found.has('death')) drop('apology');
  if (found.has('won')) drop('accused');
  // Something thrown in fun is not a blow.
  if (/\b(?:pillow|snowball|popcorn|balled.up|paper ball)\b/.test(whole)) drop('struck');
}

export function noticeLocally(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  let plain = text;
  for (const [re, to] of FIXES) plain = plain.replace(re, to);
  const found = new Map<string, number>();
  const prose = !/\b(?:you|your|u|ur)\b/i.test(plain.replace(/"[^"]*"/g, ' '));
  // Capitals are only visible before the text is lowered.
  if (/\b[A-Z]{2,}(?:[ ']+[A-Z]+)*[ ']+[A-Z]{2,}\b[^a-z.?]{0,20}!|\b[A-Z]{5,}!/.test(plain)) found.set('raised_voice', 0.6);
  const whole: string[] = [];
  const sentences: Sentence[] = [];
  let start = 0;
  for (const p of parts(normalise(plain))) {
    const t = p.text;
    whole.push(t);
    for (const raw of t.split(/(?<=[.!?;\n])|\n/)) {
      let s = raw.replace(/[.!;\n]+\s*$/, '').trim();
      if (!s) continue;
      if (prose && p.kind !== 'say') s = addressed(s);
      sentences.push({ text: s, kind: p.kind, start, past: ELSEWHEN.test(s) });
      start += s.length + 1;
    }
  }
  read(sentences, found);
  settle(whole.join(' '), found);
  for (const [id, v] of found) out[id] = Math.round(Math.min(v, 0.95) * 100) / 100;
  return out;
}
