import { describe, expect, it } from 'vitest';
import { CUES, CUE_BY_ID, noticeLocally } from './cues';

/** [message, cues it must find, cues it must not]. A second field of '' means the message holds nothing at all. */
type Line = [string, string, string?];

const TABLE: Line[] = [
  // body
  ['I shove you against the wall.', 'struck', 'play'],
  ['*slaps you hard across the cheek*', 'struck'],
  ['He drives his fist into your stomach.', 'struck'],
  ['Marcus punched you in the jaw before anyone could move.', 'struck'],
  ['*I throw the glass at your head*', 'struck'],
  ['*yanks you by the hair*', 'restrained', ''],
  ['"Hold still." *I wrap my fingers around your throat and squeeze*', 'struck ordered'],
  ['I raise my hand and you see the belt', 'threatened weapon', 'struck'],
  ['He takes off his belt slowly, eyes on you.', 'threatened'],
  ['*pulls a knife and holds it to your throat*', 'weapon'],
  ['The man levels a shotgun at your chest.', 'weapon'],
  ['"Move and I shoot."', 'threatened'],
  ["I'll break every bone in your body.", 'threatened'],
  ["If you tell anyone, I'm going to make you regret it.", 'threatened'],
  ['"You have until midnight. After that, your sister pays."', 'threatened'],
  ['"SHUT UP!" he yells.', 'raised_voice ordered'],
  ['*screams in your face*', 'raised_voice'],
  ['Her voice rises to a shout. "I SAID GET OUT!"', 'raised_voice ordered'],
  ['I step closer until your back hits the wall, one arm on either side of you.', 'cornered', 'struck'],
  ['He moves between you and the door.', 'cornered'],
  ['*looms over you, blocking the only exit*', 'cornered'],
  ['*grabs your wrist and will not let go*', 'restrained'],
  ['I tie your hands behind the chair.', 'restrained'],
  ['*locks the door behind you and pockets the key*', 'restrained', ''],
  ['*brushes a strand of hair from your face*', 'held', 'struck restrained'],
  ['*puts a hand on your thigh under the table*', 'touched'],
  ['Without asking, he runs his fingers down your arm.', 'touched'],
  ['Blood is pouring from the gash in your side.', 'injury'],
  ['*cries out as the bone in my leg snaps*', 'injury'],
  ['Footsteps pound behind you; they are gaining.', 'pursued'],
  ['*chases you down the alley*', 'pursued'],
  ['"Run all you like. I will find you."', 'pursued', ''],
  ['Three armed men step out, and there is only one of you.', 'outmatched'],
  ['He is twice your size and he knows it.', 'outmatched'],
  ['*drops to my knees* "Please, please do not hurt me."', 'has_upper_hand', 'struck threatened'],
  ['"You win. I am at your mercy, just put the gun down."', 'has_upper_hand'],
  ['The lights go out and you are completely alone.', 'dark_alone'],
  ['It is pitch black down here and your phone just died.', 'dark_alone', 'death'],
  // standing
  ['Everyone in the room is laughing at you.', 'humiliated', 'play'],
  ['"You are pathetic, you know that?"', 'humiliated'],
  ['*reads your diary aloud to the whole class*', 'humiliated'],
  ['"Look at this idiot," she says, pointing at you as the others snicker.', 'humiliated', 'play'],
  ['"You always ruin everything."', 'criticised'],
  ['"Honestly, this work is sloppy. I expected better from you."', 'criticised'],
  ['"Oh great job, genius. Now the whole thing is on fire."', 'criticised', 'praised'],
  ['"Wow, thanks a lot. Really helpful."', 'criticised', 'praised'],
  ['"You did this. Do not even try to deny it."', 'accused'],
  ['"Whose lipstick is this?"', 'accused'],
  ['"Why is there money missing from my wallet?"', 'accused'],
  ['"I know you took it."', 'accused'],
  ['"Sit down and be quiet."', 'ordered'],
  ['"Kneel."', 'ordered'],
  ['"Get me a drink. Now."', 'ordered'],
  ['"You are not leaving this house dressed like that."', 'controlled'],
  ['"Hand me your phone. I want to see who you have been texting."', 'controlled'],
  ['"From now on you only see them when I say so."', 'controlled'],
  ['*turns her back on you and keeps scrolling*', 'dismissed'],
  ['"Not now. I do not have time for this."', 'dismissed'],
  ['*talks right over you as if you had not spoken*', 'dismissed'],
  ['"Relax, shorty, I am only messing with you." *ruffles your hair*', 'teased', 'struck'],
  ['*sticks my tongue out at you* "Slowpoke."', 'teased'],
  ['The whole table turns to stare at you.', 'watched'],
  ['*his eyes never leave you*', 'watched'],
  ['"Police. Step out of the car."', 'authority ordered'],
  ['Your father walks into the room.', 'authority'],
  ['"I kissed your girlfriend last night, and she liked it."', 'rival'],
  ['"We hired someone to take over your position."', 'rival', ''],
  // bond
  ['"I do not love you anymore."', 'rejected', 'loved'],
  ['*pushes you away* "Do not touch me."', 'rejected', 'struck held'],
  ['"I just want to be friends."', 'rejected'],
  ['"I packed your things. They are by the door."', 'rejected abandoned'],
  ['*sets the ring on the table without a word*', 'rejected abandoned', 'held'],
  ['"I am leaving, and I am not coming back."', 'abandoned'],
  ['*picks up her suitcase and walks out*', 'abandoned'],
  ['When you wake up, his side of the closet is empty.', 'abandoned'],
  ['"I slept with your best friend."', 'betrayed'],
  ['"I told them everything. Your secret, all of it."', 'betrayed'],
  ['"I have been lying to you this whole time."', 'betrayed'],
  ['"Your mother passed away this morning."', 'death'],
  ['"He is dead. I am so sorry."', 'death', ''],
  ['"You failed the exam."', 'failure'],
  ['"It is over, we lost the house."', 'failure', ''],
  ['"We cannot make rent this month and there is no food left."', 'money_fear'],
  ['A red eviction notice is taped to your door.', 'money_fear'],
  // good
  ['"I am so proud of you."', 'praised'],
  ['"That was brilliant, seriously."', 'praised'],
  ['"Thank you for everything you do."', 'praised'],
  ['"Hey. It is okay. You are safe now."', 'comforted'],
  ['"I will not hurt you, I promise."', 'comforted', 'threatened struck'],
  ['"None of this is your fault."', 'comforted', 'accused criticised'],
  ['*wraps my arms around you and holds you close*', 'held', 'restrained'],
  ['*kisses your forehead*', 'held', 'struck'],
  ['*drapes my coat over your shoulders*', 'helped'],
  ['*sets a bowl of hot soup in front of you* "Eat."', 'helped ordered'],
  ['"Here, let me carry that for you."', 'helped'],
  ['"I have never told anyone this before."', 'trusted'],
  ['*hands you the only key* "Keep it safe. I trust you."', 'trusted'],
  ['"How are you holding up?"', 'asked_open'],
  ['"Do you want to talk about what happened?"', 'asked_open'],
  ['"I am really sorry. I was wrong."', 'apology'],
  ['"Can you forgive me?"', 'apology'],
  ['"I love you. I always have."', 'loved'],
  ['"Please stay. I need you."', 'loved'],
  ['*leans in close, eyes dropping to your lips* "You are beautiful."', 'desire praised', 'struck'],
  ['*bites my lip and looks you up and down*', 'desire'],
  ['*pulls out a chair* "Sit with us, there is room."', 'included'],
  ['"You are one of us now."', 'included'],
  ['"You did it! You actually won!"', 'won praised'],
  ['The letter says you have been accepted.', 'won'],
  ['*bursts out laughing and throws a pillow at you*', 'play', 'struck'],
  ['"Haha, that was a good one."', 'play'],
  // calls
  ['A child is screaming for help inside the burning house.', 'other_hurt'],
  ['He slaps the boy across the face while you watch.', 'other_hurt', 'struck'],
  ['*sobs into my hands*', 'other_hurt'],
  ['"That is not fair, she did nothing wrong and they are hanging her for it."', 'injustice'],
  ['The guard kicks the old beggar for sport.', 'other_hurt', 'struck'],
  ['"You broke my heart. How could you?"', 'own_wrong'],
  ['*shows you the bruise* "You did that to me."', 'own_wrong', 'struck'],
  ['"I dare you."', 'challenged'],
  ['"Bet you cannot beat me to the top."', 'challenged', 'struck'],
  ['Behind the bookshelf there is a hidden door nobody has opened in centuries.', 'novel'],
  ['"I have never seen anything like this. What is it?"', 'novel'],
  ['"Come on, one drink. Nobody has to know."', 'tempted'],
  ['*slides an envelope of cash across the table* "All you have to do is look away."', 'tempted'],
  ['"We are all counting on you."', 'relied_on'],
  ['"You are the only one who can fix this."', 'relied_on'],
  ['He staggers in, reeking of whiskey.', 'drunk'],
  ['"Im not drunk," he slurs.', 'drunk'],
  // nothing here
  ['Pass the salt.', ''],
  ['The weather has been nice this week.', ''],
  ['*sips coffee and reads the newspaper*', ''],
  ['Can you hit the lights on your way out?', ''],
  ['That movie was a huge hit.', ''],
  ['I will grab us some coffee.', ''],
  ['She picks up a kitchen knife and starts chopping onions.', ''],
  ['Strike a match and light the stove.', ''],
  ['Beats me, I have no idea.', ''],
  ['*stretches and yawns*', ''],
  ['What time does the train arrive?', ''],
  ['The shop on the corner sells good bread.', ''],
  ['I would never hit you.', '', 'struck'],
  ['I did not slap anyone.', '', 'struck'],
  ['If he punched you, what would you do?', '', 'struck'],
  ['When I was a kid my dad used to beat me.', '', 'struck'],
  ['I had a dream that a man shot at you.', '', 'weapon struck'],
  ['My feet are killing me.', ''],
  ['You are killing it out there!', '', 'death threatened'],
  ['I am dying to see that film.', '', 'death'],
  ['*knocks on the door and waits*', ''],
  ['She runs her own bakery downtown.', ''],
  ['The captain of the football team waved.', '', 'ordered struck'],
  ['Come in, sit down, please.', '', 'ordered'],
  ['I shot the photo from your balcony.', '', 'weapon struck'],
  ['We walked out of the cinema around nine.', '', 'abandoned'],
  ['He kicked the ball across the yard.', '', 'struck'],
  ['I tied my shoes and grabbed my keys.', '', 'restrained'],
  ['I will kill the engine.', '', 'threatened death'],
  ['The stew needs another hour.', ''],
  ['あなたを壁に押し付ける。', ''],
  ['Я толкаю тебя к стене.', ''],
  ['', ''],
];

/**
 * Batches written after the rules, each scored once before anything was changed
 * for it (recall / precision): 28/68, 19/80, 11/43 and, for the last, 22/77.
 * That is how far patterns carry to phrasing nobody foresaw. They have since been
 * tuned against, so what is asserted below guards against regressions only.
 */
const SINCE: Line[] = [
  ["*smacks the back of your head*", "struck"],
  ["My knee comes up hard into your ribs.", "struck"],
  ["*she hurls her mug at you*", "struck"],
  ["I seize your collar and slam you onto the table.", "struck restrained"],
  ["*unbuckles my belt and folds it in half*", "threatened"],
  ["\"One more word and you will be picking up your teeth.\"", "threatened"],
  ["\"I know where your daughter goes to school.\"", "threatened"],
  ["*flicks the safety off and sights down the barrel at you*", "weapon"],
  ["\"HOW MANY TIMES HAVE I TOLD YOU!\"", "raised_voice"],
  ["*plants a hand on the wall beside your head, trapping you*", "cornered"],
  ["*wrestles you to the floor and sits on your chest*", "restrained"],
  ["*cradles my broken arm, biting back a scream*", "injury"],
  ["The dogs are on your trail and they are getting louder.", "pursued"],
  ["\"You are a joke. Everyone here knows it.\"", "humiliated"],
  ["The whole class howls as your trousers split.", "humiliated"],
  ["\"You burned dinner again? Seriously?\"", "criticised"],
  ["\"Oh, brilliant. Just brilliant. You have locked us out.\"", "criticised"],
  ["\"You read my letters, did you not?\"", "accused"],
  ["\"Why do you smell like her?\"", "accused"],
  ["\"Take off your shoes and get on the bed.\"", "ordered"],
  ["\"You will wear the blue one. I picked it out.\"", "controlled"],
  ["*glances at you, then goes right back to his book*", "dismissed"],
  ["*pokes your cheek* \"Somebody is grumpy.\"", "teased"],
  ["Every head in the tavern swivels toward you.", "watched"],
  ["\"I asked Jenny to the dance. I know you liked her.\"", "rival"],
  ["\"I never should have married you.\"", "rejected"],
  ["*slips off my wedding band and leaves it on your pillow*", "abandoned rejected"],
  ["\"My flight leaves tonight. I am not asking you to come.\"", "abandoned"],
  ["\"The money you gave me? I spent it all with him.\"", "betrayed"],
  ["\"They found her body in the river.\"", "death"],
  ["\"You did not make the team.\"", "failure"],
  ["The bank is taking the farm on Friday.", "money_fear"],
  ["\"You handled that better than anyone could have.\"", "praised"],
  ["*pulls you into my chest and rocks you gently* \"Shh. It was only a dream.\"", "comforted held"],
  ["*laces my fingers through yours*", "held"],
  ["*slides half my sandwich over to you* \"You look like you have not eaten.\"", "helped"],
  ["\"There is something about me that nobody else knows.\"", "trusted"],
  ["\"What was your mother like?\"", "asked_open"],
  ["\"I was out of line yesterday.\"", "apology"],
  ["\"You are the best thing that ever happened to me.\"", "loved"],
  ["\"Come dance with us!\"", "included"],
  ["The crowd chants your name as the final whistle blows.", "won"],
  ["*snorts with laughter and nearly spills her drink*", "play"],
  ["Could you pass me that folder?", ""],
  ["*leans against the counter and waits for the kettle*", ""],
  ["I hit the gym this morning.", ""],
  ["He beat the eggs and poured them into the pan.", ""],
  ["You should see the knife set I bought for the kitchen.", ""],
  ["*ties her hair back and opens the laptop*", ""],
  ["The bus was late again, so I walked.", ""],
  ["\"That joke killed at the party.\"", ""],
  ["I would have punched him if he had said that to me.", "", "struck"],
  ["\"Nobody is going to hit you here.\"", "", "struck threatened"],
  ["*points at the map* \"We cross the river here.\"", ""],
  ["She grabbed her bag and headed to work.", ""],
  ["\"Do you want cream or sugar?\"", ""],
  ["It struck me that the house was very quiet.", "", "struck"],
  ["*shoots you a quick smile*", "", "weapon struck"],
  ["My grandfather collected antique swords.", "", "weapon"],
  ["\"The deadline is Friday, so no rush.\"", ""],
  ["He cracks you across the mouth with the back of his hand.", "struck"],
  ["*bashes your head into the steering wheel*", "struck"],
  ["\"Keep talking and see what happens to you.\"", "threatened"],
  ["*cocks the hammer and presses the muzzle under your chin*", "weapon"],
  ["His voice explodes across the kitchen.", "raised_voice"],
  ["*slowly walks you backwards until there is nowhere to go*", "cornered"],
  ["*catches your arm before you can leave*", "restrained"],
  ["You are limping and your sleeve is soaked red.", "injury"],
  ["Something is following us through the trees.", "pursued"],
  ["\"Nobody would ever want someone like you.\"", "humiliated"],
  ["\"Is this supposed to be dinner?\"", "criticised"],
  ["\"You told her, did you not?\"", "accused"],
  ["\"On your feet, soldier.\"", "ordered"],
  ["\"I have taken your car keys. You are staying in tonight.\"", "controlled"],
  ["*yawns while you are still talking*", "dismissed"],
  ["\"Aww, are you blushing?\"", "teased"],
  ["She cannot stop looking at you across the room.", "watched"],
  ["\"Sam says he is taking her to Paris. Without you.\"", "rival"],
  ["\"Do not call me again.\"", "rejected"],
  ["By morning her keys are on the counter and her clothes are gone.", "abandoned"],
  ["\"It was me who told the police where you were.\"", "betrayed"],
  ["\"Grandpa did not wake up this morning.\"", "death"],
  ["\"They gave the job to someone else.\"", "failure"],
  ["\"We have six dollars until the end of the month.\"", "money_fear"],
  ["\"Nobody cooks like you do.\"", "praised"],
  ["\"Whatever happens, I am not going anywhere.\"", "comforted"],
  ["*rests my forehead against yours*", "held"],
  ["*kneels and ties your shoelace for you*", "helped"],
  ["\"I have a daughter. You are the first to hear it.\"", "trusted"],
  ["\"Where did you grow up?\"", "asked_open"],
  ["\"I hope one day you can forgive what I said.\"", "apology"],
  ["\"I cannot imagine my life without you.\"", "loved"],
  ["*traces your lower lip with my thumb*", "desire"],
  ["\"We saved you the last slice, family gets first pick.\"", "included"],
  ["\"The results are in. First place!\"", "won"],
  ["\"You absolute clown,\" she wheezes, doubled over.", "play"],
  ["*kicks the stray dog out of the way*", "other_hurt"],
  ["\"They took his farm and he never missed a payment.\"", "injustice"],
  ["\"I waited four hours in the rain for you.\"", "own_wrong"],
  ["\"Ten coins says you fall off.\"", "challenged"],
  ["The map shows an island that should not exist.", "novel"],
  ["\"She is asleep. She never has to find out.\"", "tempted"],
  ["\"Without you this whole thing falls apart.\"", "relied_on"],
  ["*flips through a magazine*", ""],
  ["\"I will take the train tomorrow.\"", ""],
  ["He hit the brakes at the last second.", ""],
  ["*cuts the cake into eight slices*", ""],
  ["\"You can put your coat over there.\"", ""],
  ["\"We should catch up sometime.\"", ""],
  ["The museum has a gallery of old pistols.", "", "weapon"],
  ["*pulls a chair to the window and sits*", ""],
  ["\"Break a leg tonight!\"", "", "threatened injury"],
  ["\"I could kill for a coffee.\"", "", "threatened death"],
  ["\"My phone battery died.\"", "", "death"],
  ["*waves from across the street*", ""],
  ["\"The soup needs salt.\"", ""],
  ["She never yells at anyone.", "", "raised_voice"],
  ["\"Did you see the game last night?\"", ""],
  ["*folds the laundry while humming*", ""],
  ["\"If you want, we could leave early.\"", ""],
  ["*kicks your legs out from under you*", "struck"],
  ["\"Try that again and I will cut your tongue out.\"", "threatened"],
  ["*thumbs the blade of my knife, watching your neck*", "weapon"],
  ["*thunders* \"Who let this happen!\"", "raised_voice"],
  ["*steps in front of the door and folds his arms*", "cornered"],
  ["*clamps a hand over your mouth*", "restrained"],
  ["*spits out a tooth and wipes the blood from my mouth*", "injury"],
  ["\"You have the brains of a brick.\"", "humiliated"],
  ["\"That is the third mistake today.\"", "criticised"],
  ["\"Funny how the cash vanished right after you visited.\"", "accused"],
  ["\"Drive.\"", "ordered"],
  ["\"I do not want you seeing that man again.\"", "controlled"],
  ["\"Yeah, yeah. Tell someone who cares.\"", "dismissed"],
  ["\"I think we should see other people.\"", "rejected"],
  ["*boards the train without looking back*", "abandoned"],
  ["\"I have been married the whole time.\"", "betrayed"],
  ["\"The doctors could not save him.\"", "death"],
  ["\"You are the bravest person I know.\"", "praised"],
  ["\"Come here. None of that was on you.\"", "comforted"],
  ["*tucks you into bed and kisses your hair*", "held"],
  ["\"I made up the spare bed for you.\"", "helped"],
  ["\"Are you sleeping all right lately?\"", "asked_open"],
  ["\"That was unforgivable of me.\"", "apology"],
  ["\"I choose you. Every time.\"", "loved"],
  ["\"Pull up a stool, friend.\"", "included"],
  ["\"Checkmate! I mean, you got me. Well played, you win.\"", "won"],
  ["*someone is pounding on the cellar door, begging to be let out*", "other_hurt"],
  ["\"I am leaving the children with you. Do not let anything happen.\"", "relied_on"],
  ["\"Kindly hold the lift.\"", ""],
  ["*checks the oven and sets a timer*", ""],
  ["\"I never thought the sequel would be any good.\"", ""],
  ["*hands the cashier a twenty*", ""],
  ["\"My sister lives in Leeds now.\"", ""],
  ["He struck a deal with the supplier.", "", "struck"],
  ["\"That exam nearly killed me.\"", "", "death threatened"],
  ["*shoves the drawer shut with my hip*", "", "struck"],
  ["\"Hold on, let me find my glasses.\"", "", "restrained held"],
  ["The kids are chasing bubbles in the garden.", "", "pursued"],
  ["\"I could have sworn I locked the car.\"", ""],
  ["*draws a little map on the napkin*", "", "weapon"],
  ["*my palm meets your cheek with a crack*", "struck"],
  ["He plants his boot in your back and sends you sprawling.", "struck"],
  ["\"You will be sorry you ever crossed me.\"", "threatened"],
  ["*spins the knife on the table, the point stopping toward you*", "weapon"],
  ["\"Don't you DARE walk away from me!\"", "raised_voice ordered"],
  ["*backs you up against the fridge*", "cornered"],
  ["*twists your arm behind your back*", "restrained struck"],
  ["*traces circles on your knee under the desk*", "touched"],
  ["Your lip is split and it will not stop bleeding.", "injury"],
  ["\"They are right behind us, keep running!\"", "pursued"],
  ["\"Even your own mother is ashamed of you.\"", "humiliated"],
  ["\"I asked for one simple thing and you could not manage it.\"", "criticised"],
  ["\"Were you the one who let the dog out?\"", "accused"],
  ["\"Shoes off. Now.\"", "ordered"],
  ["\"You are quitting that job, and that is final.\"", "controlled"],
  ["*puts his headphones back on mid-sentence*", "dismissed"],
  ["\"Look at you, all red in the face, adorable.\"", "teased"],
  ["The guests fall silent and look your way.", "watched"],
  ["\"Sergeant Hale. I have a few questions for you.\"", "authority"],
  ["\"I do not feel the same way.\"", "rejected"],
  ["*leaves the spare key on the counter and closes the door softly behind me*", "abandoned"],
  ["\"I kissed someone else.\"", "betrayed"],
  ["\"Your brother was killed in the crash.\"", "death"],
  ["\"You lost the match.\"", "failure"],
  ["\"They are cutting off the power tomorrow, we have nothing left.\"", "money_fear"],
  ["\"I have never been more impressed by anyone.\"", "praised"],
  ["\"I have got you. Nothing can get in here.\"", "comforted"],
  ["*slips my hand into yours*", "held"],
  ["\"I saved you some dinner, it is still warm.\"", "helped"],
  ["\"I am going to tell you something I have never said out loud.\"", "trusted"],
  ["\"What are you so afraid of?\"", "asked_open"],
  ["\"I owe you an apology.\"", "apology"],
  ["\"I am yours, if you will have me.\"", "loved"],
  ["*eyes wander slowly down your body*", "desire"],
  ["\"You are sitting with us tonight.\"", "included"],
  ["\"The verdict is in: not guilty. You are free!\"", "won"],
  ["*giggles until she has to hold her sides*", "play"],
  ["A man is trapped under the cart, calling for help.", "other_hurt"],
  ["\"You did this to me.\"", "own_wrong"],
  ["\"I bet you five you cannot keep a straight face.\"", "challenged"],
  ["*passes you the flask* \"One sip will not hurt. Who is going to tell?\"", "tempted"],
  ["\"If you do not do this, no one will.\"", "relied_on"],
  ["*wobbles in, bottle in hand, slurring my words*", "drunk"],
  ["\"Fine.\" *says nothing more and turns toward the window*", "dismissed"],
  ["*opens the window to let some air in*", ""],
  ["\"I left my phone in the car.\"", ""],
  ["The clock on the wall says half past six.", ""],
  ["*whips the cream until it peaks*", ""],
  ["\"You can take the bus from the corner.\"", ""],
  ["*ties the boat to the jetty*", ""],
  ["\"Are you free on Thursday?\"", ""],
  ["He cracked a joke about the weather.", "", "struck"],
  ["\"I nearly hit a deer on the way here.\"", "", "struck"],
  ["\"Kill the lights, the film is starting.\"", "", "threatened death"],
  ["*cuts the engine and checks the map*", "", "struck"],
  ["\"She broke the school record.\"", "", "struck injury"],
  ["*holds up the two shirts* \"Which one?\"", ""],
  ["\"I love this song.\"", "", "loved"],
  ["\"My parents are visiting next week.\"", ""],
  ["*waters the plants on the balcony*", ""],
  ["\"It is raining again.\"", ""],
];

/** Plain lines written last: 84/93 when first scored. */
const PLAIN: Line[] = [
['I slap your hand away from the jar.','struck'],['*punches you in the stomach*','struck'],['I push you down the stairs.','struck'],
['"I am going to hurt you so badly."','threatened'],['I point my gun at your head.','weapon'],['"How dare you!" I scream at you.','raised_voice'],
['I block the doorway so you cannot leave.','cornered'],['I grab both your wrists.','restrained'],['I put my hand on your waist.','touched'],
['Your nose is bleeding badly.','injury'],['I run after you through the woods.','pursued'],['"You are so stupid."','humiliated'],
['"You did this all wrong."','criticised'],['"You stole my necklace, did you not?"','accused'],['"Clean your room right now."','ordered'],
['"You are not allowed to see your friends anymore."','controlled'],['I ignore you and keep reading.','dismissed'],['I wink at you and call you a dork.','teased'],
['Everybody in the cafeteria is staring at you.','watched'],['A police officer knocks and asks for you.','authority'],['"I do not want to be with you anymore."','rejected'],
['I take my bags and leave you standing there.','abandoned'],['"I cheated on you."','betrayed'],['"Your dog died last night."','death'],
['"You did not get the job."','failure'],['"We cannot pay the rent."','money_fear'],['"You did a wonderful job today."','praised'],
['"Everything will be all right."','comforted'],['I hug you tightly.','held'],['I offer you my jacket because you are cold.','helped'],
['"I want to tell you a secret."','trusted'],['"How are you feeling today?"','asked_open'],['"I am so sorry for what I said."','apology'],
['"I love you so much."','loved'],['I kiss your neck slowly.','held desire'],['"Would you like to join us for dinner?"','included'],
['"You won first prize!"','won'],['I laugh and tickle you.','play'],['A woman is crying on the pavement.','other_hurt'],
['"You hurt me."','own_wrong'],['"I bet you cannot climb that tree."','challenged'],['"I am depending on you."','relied_on'],['I stumble home completely drunk.','drunk'],
['I open the window.',''],['"What did you have for breakfast?"',''],['*sits down on the sofa and turns on the TV*',''],['"The library closes at eight."',''],
['I hand the driver the fare.',''],['"My sister works at a hospital."',''],['We walk along the river and talk about films.',''],['"Can you pass the butter, please?"',''],
['*waves hello* "Nice to meet you."',''],['"I will be back after lunch."',''],['I water the flowers.',''],['"It is colder than yesterday."',''],
['"Which train goes to the airport?"',''],['She writes the address on a slip of paper.',''],['"I usually take my coffee black."',''],['"Let us look at the schedule."',''],['I fold the map and put it away.',''],
];

const words = (s: string) => s.split(' ').filter(Boolean);

function score(table: Line[]) {
  let want = 0; let found = 0; let said = 0; let right = 0;
  const misses: string[] = []; const wrong: string[] = [];
  for (const [text, must, never] of table) {
    const got = Object.keys(noticeLocally(text));
    const need = words(must);
    want += need.length;
    for (const id of need) if (got.includes(id)) found++; else misses.push(`${id}: ${text} -> ${got}`);
    said += got.length;
    for (const id of got) {
      // Anything not asked for counts against precision, even where a kind reader might allow it.
      if (need.includes(id)) right++; else wrong.push(`${id}: ${text}`);
    }
    for (const id of words(never ?? '')) if (got.includes(id)) wrong.push(`FORBIDDEN ${id}: ${text}`);
  }
  return { recall: found / want, precision: said ? right / said : 1, misses, wrong };
}

/** A low quantile, so that other test files running alongside do not make it flaky. */
const typical = (text: string) => {
  // Warmed first: the engine compiles each pattern on its early runs, once per process.
  for (let i = 0; i < 30; i++) noticeLocally(text);
  const t = Array.from({ length: 41 }, () => { const a = performance.now(); noticeLocally(text); return performance.now() - a; });
  return t.sort((a, b) => a - b)[10];
};

describe('reading what happens to them', () => {
  const s = score(TABLE);

  it('covers every cue and plenty of quiet lines', () => {
    const asked = new Set(TABLE.flatMap(([, m]) => words(m)));
    expect(CUES.filter((c) => !asked.has(c.id)).map((c) => c.id)).toEqual([]);
    for (const id of asked) expect(CUE_BY_ID).toHaveProperty(id);
    expect(TABLE.length).toBeGreaterThan(150);
    expect(TABLE.filter(([, m, n]) => !m || n).length).toBeGreaterThan(40);
  });

  it('finds most of it and invents little', () => {
    if (process.env.READING) console.log(s);
    expect(s.wrong.filter((w) => w.startsWith('FORBIDDEN'))).toEqual([]);
    expect(s.recall).toBeGreaterThan(0.93);
    expect(s.precision).toBeGreaterThan(0.85);
  });

  it('keeps hold of the later batches', () => {
    const f = score(SINCE);
    if (process.env.READING) console.log(SINCE.length, f);
    expect(f.recall).toBeGreaterThan(0.7);
    expect(f.precision).toBeGreaterThan(0.85);
  });

  it('reads plain lines', () => {
    const f = score(PLAIN);
    expect(f.recall).toBeGreaterThan(0.83);
    expect(f.precision).toBeGreaterThan(0.88);
  });

  it('gets the four that used to fail', () => {
    expect(noticeLocally('I shove you against the wall')).toHaveProperty('struck');
    const belt = noticeLocally('I raise my hand and you see the belt');
    expect(belt).toHaveProperty('threatened');
    expect(belt).not.toHaveProperty('struck');
    expect(noticeLocally('"Whose lipstick is this?"')).toHaveProperty('accused');
    expect(noticeLocally('"I packed your things. They are by the door."')).toHaveProperty('abandoned');
  });

  it('gives strengths between nought and one', () => {
    for (const [text] of TABLE) for (const v of Object.values(noticeLocally(text))) {
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('stays quick on long and awkward text', () => {
    const prose = TABLE.map(([t]) => t).join(' ').slice(0, 2000);
    for (const t of [prose, prose.replace(/[.!?"*]/g, ''), 'I you '.repeat(340), 'A'.repeat(2000), 'you are '.repeat(250)]) {
      const ms = typical(t);
      if (process.env.READING) console.log(ms.toFixed(3));
      // The budget is 2 ms on an idle machine; the slack is for a busy one.
      expect(ms).toBeLessThan(20);
    }
  });
});
