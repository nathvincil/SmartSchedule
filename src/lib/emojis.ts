// A broad emoji catalog grouped by category. The system emoji keyboard (via a
// text input) covers anything not listed here, so this is a convenience grid.

const RAW: { key: string; icon: string; chars: string }[] = [
  { key: "smileys", icon: "😀", chars: "😀😃😄😁😆😅😂🤣🥲😊😇🙂🙃😉😌😍🥰😘😗😙😚😋😛😝😜🤪🤨🧐🤓😎🥳🤩😏😒😞😔😟😕🙁☹️😣😖😫😩🥺😢😭😤😠😡🤬🤯😳🥵🥶😱😨😰😥😓🤗🤔🫡🤭🫢🤫🤥😶😐😑😬🙄😯😦😧😮😲🥱😴🤤😪😵🤐🥴🤢🤮🤧😷🤒🤕🤑🤠😈👿👹👺🤡💩👻💀☠️👽👾🤖🎃😺😸😹😻😼😽🙀😿😾" },
  { key: "people", icon: "🤚", chars: "👋🤚🖐✋🖖👌🤌🤏✌️🤞🫰🤟🤘🤙👈👉👆🖕👇☝️👍👎✊👊🤛🤜👏🙌🫶👐🤲🤝🙏💪🦾🦵🦶👂👃🧠🫀🫁🦷🦴👀👁👅👄🫦🧑👶👦👧👨👩🧓👴👵🧔👮🕵️💂👷🤴👸👰🤵🧑‍🎓🧑‍🏫🧑‍⚕️🧑‍🍳🧑‍🔧🧑‍💻🧑‍🚀🦸🦹🧙🧚🧛🧜🧝🤰🤱🙇💁🙅🙆🙋🧏🤦🤷🙎🙍💇💆🧖💅🤳💃🕺👯🧘🚶🏃🧎" },
  { key: "nature", icon: "🐻", chars: "🐶🐱🐭🐹🐰🦊🐻🐼🐨🐯🦁🐮🐷🐸🐵🙈🙉🙊🐒🐔🐧🐦🐤🦆🦅🦉🦇🐺🐗🐴🦄🐝🪲🐛🦋🐌🐞🐜🪳🦟🦗🕷🦂🐢🐍🦎🦖🐙🦑🦐🦞🦀🐡🐠🐟🐬🐳🐋🦈🐊🐅🐆🦓🦍🦧🦣🐘🦛🦏🐪🐫🦒🦘🦬🐃🐂🐄🐎🐖🐏🐑🦙🐐🦌🐕🐩🦮🐈🐓🦃🦤🦚🦜🦢🦩🕊🐇🦝🦨🦡🦫🦦🦥🐁🐀🐿🦔🐾🐉🐲🌵🎄🌲🌳🌴🪵🌱🌿☘️🍀🎍🪴🎋🍃🍂🍁🍄🐚🪨🌾💐🌷🌹🥀🌺🌸🌼🌻🌞🌝🌛🌜🌚🌕🌖🌗🌘🌑🌒🌓🌔🌙🌎🌍🌏🪐💫⭐🌟✨⚡☄️💥🔥🌪🌈☀️🌤⛅🌥☁️🌦🌧⛈🌩🌨❄️☃️⛄🌬💨💧💦☔🌊" },
  { key: "food", icon: "🍔", chars: "🍏🍎🍐🍊🍋🍌🍉🍇🍓🫐🍈🍒🍑🥭🍍🥥🥝🍅🍆🥑🥦🥬🥒🌶🫑🌽🥕🫒🧄🧅🥔🍠🥐🥯🍞🥖🥨🧀🥚🍳🧈🥞🧇🥓🥩🍗🍖🦴🌭🍔🍟🍕🫓🥪🥙🧆🌮🌯🫔🥗🥘🫕🥫🍝🍜🍲🍛🍣🍱🥟🦪🍤🍙🍚🍘🍥🥠🥮🍢🍡🍧🍨🍦🥧🧁🍰🎂🍮🍭🍬🍫🍿🍩🍪🌰🥜🍯🥛🍼🫖☕🍵🧃🥤🧋🍶🍺🍻🥂🍷🥃🍸🍹🧉🍾🧊🥢🍽🍴🥄" },
  { key: "travel", icon: "✈️", chars: "🚗🚕🚙🚌🚎🏎🚓🚑🚒🚐🛻🚚🚛🚜🦯🦽🦼🛴🚲🛵🏍🛺🚨🚔🚍🚘🚖🚡🚠🚟🚃🚋🚞🚝🚄🚅🚈🚂🚆🚇🚊🚉✈️🛫🛬🛩💺🛰🚀🛸🚁🛶⛵🚤🛥🛳⛴🚢⚓🪝⛽🚧🚦🚥🗺🗿🗽🗼🏰🏯🏟🎡🎢🎠⛲⛱🏖🏝🏜🌋⛰🏔🗻🏕⛺🏠🏡🏘🏚🏗🏭🏢🏬🏣🏤🏥🏦🏨🏪🏫🏩💒🏛⛪🕌🕍🛕🕋🌁🌃🏙🌄🌅🌆🌇🌉♨️🎑" },
  { key: "activities", icon: "⚽", chars: "⚽🏀🏈⚾🥎🎾🏐🏉🥏🎱🪀🏓🏸🏒🏑🥍🏏🪃🥅⛳🪁🏹🎣🤿🥊🥋🎽🛹🛼🛷⛸🥌🎿⛷🏂🪂🏋️🤼🤸⛹️🤺🤾🏌️🏇🧘🏄🏊🤽🚣🧗🚵🚴🏆🥇🥈🥉🏅🎖🏵🎗🎫🎟🎪🤹🎭🩰🎨🎬🎤🎧🎼🎹🥁🪘🎷🎺🪗🎸🪕🎻🎲♟🎯🎳🎮🎰🧩🃏🀄🎴" },
  { key: "objects", icon: "💡", chars: "⌚📱📲💻⌨🖥🖨🖱🖲🕹💽💾💿📀📼📷📸📹🎥📽🎞📞☎️📟📠📺📻🎙🎚🎛🧭⏱⏲⏰🕰⌛⏳📡🔋🔌💡🔦🕯🪔🧯🛢💸💵💴💶💷🪙💰💳🧾💎⚖️🪜🧰🪛🔧🔨⚒🛠⛏🪚🔩⚙️🪤🧱⛓🧲🔫💣🧨🪓🔪🗡⚔️🛡🚬⚰️🪦⚱️🏺🔮📿🧿💈⚗️🔭🔬🕳🩹🩺💊💉🩸🧬🦠🧫🧪🌡🧹🪠🧺🧻🚽🚰🚿🛁🛀🧼🪥🪒🧽🪣🧴🛎🔑🗝🚪🪑🛋🛏🛌🧸🪆🖼🪞🪟🛍🛒🎁🎈🎏🎀🪄🪅🎊🎉🎎🏮🎐🧧✉️📩📨📧💌📦🏷📜📃📄📑🧾📊📈📉🗒🗓📆📅📇🗃🗳🗄📋📁📂🗂🗞📰📓📔📒📕📗📘📙📚📖🔖🧷🔗📎🖇📐📏🧮📌📍✂️🖊🖋✒️🖌🖍📝✏️🔍🔎🔏🔐🔒🔓" },
  { key: "symbols", icon: "❤️", chars: "❤️🧡💛💚💙💜🖤🤍🤎💔❣️💕💞💓💗💖💘💝💟❤️‍🔥❤️‍🩹💋💯💢💥💫💦💨🕳💬💭🗯💤❇️✨🎉🎊⭐🌟⚡🔥💎🏆🎯✅☑️✔️❌⭕🚫💯❗❓‼️⁉️💲💱➕➖➗✖️♾️🟰♻️⚜️🔰✳️❎🌐💠Ⓜ️🅰️🅱️🆎🅾️🆑🆒🆓🆔🆕🆖🆗🆙🆚🔴🟠🟡🟢🔵🟣⚫⚪🟤🟥🟧🟨🟩🟦🟪⬛⬜🟫🔺🔻🔸🔹🔶🔷♠️♣️♥️♦️♈♉♊♋♌♍♎♏♐♑♒♓⛎🔔🕐🕑🕒🕓🕔🕕🕖🕗🕘🕙🕚🕛" },
];

function splitEmoji(s: string): string[] {
  const Seg = (Intl as any)?.Segmenter;
  if (typeof Seg === "function") {
    try {
      const seg = new Seg(undefined, { granularity: "grapheme" });
      return Array.from(seg.segment(s), (x: any) => x.segment).filter((c) => c.trim());
    } catch {
      /* fall through */
    }
  }
  return [...s].filter((c) => c.trim());
}

export interface EmojiCategory {
  key: string;
  icon: string;
  emojis: string[];
}

export const EMOJI_CATEGORIES: EmojiCategory[] = RAW.map((c) => ({ key: c.key, icon: c.icon, emojis: dedupe(splitEmoji(c.chars)) }));

function dedupe(arr: string[]): string[] {
  return Array.from(new Set(arr));
}

/** Returns the last emoji grapheme typed into a text value (for system-keyboard entry). */
export function lastEmoji(value: string): string | null {
  const parts = splitEmoji(value);
  for (let i = parts.length - 1; i >= 0; i--) {
    if (/\p{Extended_Pictographic}/u.test(parts[i])) return parts[i];
  }
  return null;
}
