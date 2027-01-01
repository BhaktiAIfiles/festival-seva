// Festival Seva: what each ingredient is, so Vegan and Ekadasi labels are always worked out from the
// ingredients and method, never ticked by hand. If anything isn't recognised, no label is given.
//
// ek: 2 = no list we compared leaves it out (fresh ginger is counted as a vegetable, not a spice), 1 = accepted on most, 0 = avoided (grains, beans and things made from
// them or often mixed with them), null = depends on what is in it. vegan: true, false, or null = depends.
// Lists compared: iskcondesiretree.com/page/ekadasi-observance (quotes the Pancaratra Pradipa),
// purebhakti.com Vaisnava calendar, and "What to eat or not to eat on Ekadashi" (dipika.org.za).
// Where they differ the food is never marked 2; where one names a likely flour mix, it is 0 or carries a caution.

const PURE = "Use a pure, unmixed pack: some are mixed with grain flour.";
const SPICE = "Use whole spices or grind your own: shop-ground spices can contain flour.";
// [key, vegan, ek, other names, caution on Ekadasi]
const FOODS = [
  // ---- dairy and other animal foods
  ["ghee", false, 2, "clarified butter"], ["butter", false, 2, "unsalted butter|makkhan"], ["milk", false, 2, "whole milk|cow milk|doodh"],
  ["yogurt", false, 2, "yoghurt|curd|dahi|hung curd|plain yogurt"], ["buttermilk", false, 2, "chaas"], ["paneer", false, 2, "chenna|chhena|fresh curd cheese"],
  ["cream", false, 2, "heavy cream|whipping cream|malai"], ["khoya", false, 1, "khoa|mawa"], ["milk powder", false, 1, "powdered milk|dried milk", "Some milk powder contains soy lecithin: check the pack."],
  ["condensed milk", false, 1, "sweetened condensed milk"], ["cheese", false, null, "mozzarella|cheddar|parmesan|feta|cream cheese|cottage cheese|ricotta"], ["sour cream", false, null, ""], ["whey", false, 1, ""], ["ice cream", false, null, ""],
  ["honey", false, 1, ""], ["ghevar", false, 0, ""], ["rasgulla", false, null, "rasagulla"],
  // ---- plant milks, creams and fats
  ["coconut milk", true, 2, "thick coconut milk|thin coconut milk"], ["coconut cream", true, 2, ""], ["coconut condensed milk", true, 1, "condensed coconut milk"], ["coconut yogurt", true, null, "vegan yogurt|plant yogurt|soy yogurt"],
  ["cashew milk", true, 2, "cashew cream"], ["almond milk", true, 2, "almond cream"], ["soy milk", true, 0, "soya milk"], ["oat milk", true, 0, ""], ["rice milk", true, 0, ""], ["plant milk", true, null, ""], ["vegan butter", true, null, "plant butter|margarine"],
  ["coconut oil", true, 2, ""], ["olive oil", true, 2, ""], ["sunflower oil", true, 1, ""], ["peanut oil", true, 1, "groundnut oil"], ["avocado oil", true, 2, ""],
  ["oil", true, null, "vegetable oil|cooking oil|neutral oil"], ["mustard oil", true, 0, ""], ["sesame oil", true, 0, "gingelly oil|til oil"], ["corn oil", true, 0, ""], ["soybean oil", true, 0, "soya oil|soy oil"], ["canola oil", true, 1, "rapeseed oil"], ["rice bran oil", true, 0, ""],
  // ---- grains
  ["rice", true, 0, "basmati|basmati rice|brown rice|jasmine rice|gobinda bhog rice|sona masuri rice|cooked rice|rice grain"], ["rice flour", true, 0, "ground rice"], ["flattened rice", true, 0, "poha|chira|chivda"], ["puffed rice", true, 0, "murmura|muri"],
  ["wheat", true, 0, "cracked wheat|dalia|daliya|bulgur|whole wheat"], ["flour", true, 0, "wheat flour|all purpose flour|plain flour|white flour|maida|atta|chapati flour|whole wheat flour|self raising flour|bread flour"], ["semolina", true, 0, "sooji|suji|rava|farina|cream of wheat"],
  ["barley", true, 0, "jau"], ["oats", true, 0, "oat|rolled oats|oatmeal"], ["rye", true, 0, ""], ["millet", true, 0, "bajra|jowar|ragi|sorghum|foxtail millet|barnyard millet|sama|sama rice|samak|samo|moraiyo|vrat ke chawal"], ["corn", true, 0, "maize|sweet corn|baby corn|popcorn|corn cob|corn kernel"], ["cornmeal", true, 0, "corn flour|polenta|makki atta|cornflour|cornstarch|corn starch"], ["corn syrup", true, 0, ""],
  ["pasta", null, 0, "noodle|macaroni|spaghetti"], ["vermicelli", true, 0, "sevai|semiya|seviyan"], ["bread", null, 0, "bread crumb|breadcrumb|bun"], ["chapati", true, 0, "chapatti|roti"], ["puri", true, 0, "poori"], ["starch", true, 0, "modified starch|custard powder"], ["boondi", true, 0, ""], ["yeast", true, 0, ""],
  // ---- beans, peas and lentils
  ["chickpea flour", true, 0, "besan|gram flour|chana flour"], ["chickpeas", true, 0, "chickpea|garbanzo|chana|kabuli chana|kala chana|chole"], ["chana dal", true, 0, "split chickpea|bengal gram"], ["mung dal", true, 0, "moong dal|split mung bean|split moong|yellow mung dal"], ["mung beans", true, 0, "mung|moong|whole mung|green gram|mung sprout|sprouted mung bean|sprouted mung"],
  ["toor dal", true, 0, "tur dal|toovar dal|arhar dal|pigeon pea"], ["urad dal", true, 0, "urad|black gram"], ["lentils", true, 0, "lentil|dal|dahl|daal|dhal|masoor dal|red lentil"], ["kidney beans", true, 0, "kidney bean|rajma"], ["beans", true, 0, "bean|black bean|butter bean|lima bean|black eyed pea|bean sprout|sprout|lobia"], ["green beans", true, 0, "french bean|string bean|runner bean"], ["peas", true, 0, "green pea|matar|snow pea|split pea"],
  ["soy", true, 0, "soya|soybean|soy chunk|soya chunk|soy sauce|tempeh|edamame"], ["tofu", true, 0, "silken tofu"], ["papadam", true, 0, "papad|papadum|poppadom|pappadam"], ["sambar powder", true, 0, "rasam powder"],
  // ---- non-grain flours and starches
  ["buckwheat", true, 2, "buckwheat groat|kasha|buckwheat grit|cream of buckwheat|kuttu"], ["buckwheat flour", true, 2, "kuttu flour|kuttu atta|kuttu ka atta", PURE], ["water chestnut flour", true, 1, "singhara flour|singhara atta|singhara|water chestnut", PURE], ["amaranth", true, 1, "rajgira|amaranth seed"], ["amaranth flour", true, 1, "rajgira flour", PURE], ["quinoa", true, 1, ""],
  ["sago", true, 1, "sabudana|sago pearl|tapioca pearl", "Use a pure brand of sago: some is mixed with grain flour or starch, and some lists avoid it."], ["tapioca starch", true, 1, "tapioca|tapioca flour", PURE], ["arrowroot", true, 1, "arrowroot powder|arrowroot starch|arrowroot flour", PURE], ["potato starch", true, 1, "potato flour", PURE], ["cassava", true, 1, "yuca|cassava flour", PURE], ["coconut flour", true, 1, ""], ["almond flour", true, 2, "ground almond|almond meal"],
  ["baking powder", true, 0, ""], ["grain-free baking powder", true, 1, "cornstarch free baking powder|corn free baking powder|gluten and corn free baking powder", "Check the baking powder pack says corn-free: most contain corn starch."], ["baking soda", true, 1, "bicarbonate of soda|soda bicarbonate", "Two of the three lists we compared avoid baking soda."], ["eno", true, 0, "fruit salt"], ["citric acid", true, 1, ""],
  // ---- vegetables
  ["potato", true, 2, "aloo|baby potato"], ["sweet potato", true, 1, "yam|shakarkandi"], ["pumpkin", true, 2, "kaddu|butternut squash|butternut"], ["squash", true, 2, "yellow squash"], ["zucchini", true, 1, "courgette"], ["cucumber", true, 2, ""], ["radish", true, 2, "mooli|daikon"], ["avocado", true, 2, ""], ["olives", true, 2, "olive"],
  ["carrot", true, 1, "gajar"], ["tomato", true, 1, "cherry tomato|tomato puree|tomato paste|canned tomato"], ["eggplant", true, 1, "aubergine|brinjal|baingan"], ["cauliflower", true, 1, "gobi"], ["broccoli", true, 1, ""], ["capsicum", true, 1, "bell pepper|green pepper|red pepper|green bell pepper|red bell pepper"], ["okra", true, 1, "bhindi|lady finger"], ["beet", true, 1, "beetroot"], ["bitter melon", true, 1, "bitter gourd|karela"], ["bottle gourd", true, 1, "lauki|loki|opo squash"], ["taro root", true, 1, "arbi|taro"], ["cabbage", true, 1, ""], ["spinach", true, 1, "palak|chard|kale|leafy green"], ["lettuce", true, 1, ""], ["celery", true, 1, ""], ["drumstick", true, 1, "moringa"], ["turnip", true, 1, ""], ["asparagus", true, 1, ""], ["artichoke", true, 1, ""], ["green papaya", true, 2, ""],
  // ---- fruit, nuts and seeds
  ["fruit", true, 2, "seasonal fruit|mixed fruit|fresh fruit|dried fruit|berry|strawberry|blueberry|raspberry"], ["banana", true, 2, "plantain|green banana"], ["apple", true, 2, "applesauce|apple sauce"], ["orange", true, 2, "orange juice|mandarin"], ["grapes", true, 2, "grape"], ["mango", true, 2, "mango pulp|green mango|raw mango"], ["pineapple", true, 2, ""], ["papaya", true, 2, ""], ["pomegranate", true, 2, "pomegranate seed"], ["pear", true, 2, ""], ["peach", true, 2, ""], ["kiwi", true, 2, ""], ["guava", true, 2, ""], ["melon", true, 2, "watermelon|cantaloupe"], ["jackfruit", true, 2, ""], ["vinegar", true, null, "white vinegar|apple cider vinegar"], ["lemon", true, 2, "lemon juice|lime|lime juice|lemon zest|lemon slice"], ["dates", true, 2, "date|medjool date"], ["raisins", true, 2, "raisin|sultana|currant"], ["fig", true, 2, ""], ["apricot", true, 2, ""], ["cranberry", true, 2, ""],
  ["coconut", true, 2, "fresh coconut|desiccated coconut|shredded coconut|dried coconut|coconut flake|coconut water|nariyal"], ["cashews", true, 2, "cashew|cashew nut|kaju"], ["almonds", true, 2, "almond|badam"], ["pistachios", true, 2, "pistachio|pista"], ["walnuts", true, 2, "walnut"], ["nuts", true, 2, "nut|pecan|hazelnut|pine nut|macadamia"], ["peanuts", true, 1, "peanut|groundnut"], ["peanut butter", true, 1, ""], ["almond butter", true, 2, "cashew butter"],
  ["fox nuts", true, 1, "fox nut|makhana|phool makhana|lotus seed|puffed lotus seed"], ["pumpkin seeds", true, 1, "pumpkin seed|melon seed|magaz"], ["sunflower seeds", true, 1, "sunflower seed"], ["poppy seeds", true, 1, "poppy seed|khus khus"], ["chia seeds", true, 1, "chia"], ["basil seeds", true, 1, "sabja"], ["psyllium", true, 1, "psyllium husk"], ["flaxseed", true, 1, "flax|flaxseed meal|ground flaxseed|ground flaxseed meal|linseed|flax meal"], ["sesame seeds", true, 0, "sesame|til|sesame seed|tahini"],
  // ---- salt, sugar, water
  ["rock salt", true, 2, "sendha namak|sea salt|pink salt|himalayan salt|sendha salt"], ["salt", true, 1, "table salt", "Use pure rock salt or sea salt from a clean pack."], ["black salt", true, 1, "kala namak"], ["sugar", true, 2, "brown sugar|cane sugar|caster sugar|raw sugar|rock sugar|mishri"], ["powdered sugar", true, 0, "icing sugar|confectioner sugar|powder sugar"], ["jaggery", true, 2, "gur|gud|palm sugar|date palm jaggery"], ["maple syrup", true, 2, ""], ["agave syrup", true, 2, "agave"], ["molasses", true, 1, ""], ["coconut sugar", true, 2, ""], ["date sugar", true, 2, "date paste|date syrup"],
  ["water", true, 2, "ice|ice water|ice cube|boiling water|hot water|warm water|cold water"], ["rose water", true, 1, "kewra water|rose petal|kewra"],
  // ---- spices and herbs
  ["ginger", true, 2, "fresh ginger|ginger root|ginger juice"], ["black pepper", true, 2, "pepper|peppercorn|black peppercorn"], ["turmeric", true, 1, "haldi|fresh turmeric", SPICE], ["cumin", true, 1, "cumin seed|jeera", SPICE], ["chilli", true, 1, "chili|chilies|chile|chilly|green chilli|red chilli|cayenne|paprika|chilli powder|red chilli powder|red pepper flake|green chili|red chili|chili powder|red chili powder", SPICE], ["coriander leaves", true, 1, "coriander leaf|fresh coriander|cilantro|dhania"], ["coriander", true, 1, "coriander seed|ground coriander|coriander powder", SPICE], ["mint", true, 1, "mint leaf|pudina"], ["curry leaves", true, 1, "curry leaf"], ["bay leaves", true, 1, "bay leaf"], ["cinnamon", true, 1, "cinnamon stick", SPICE], ["cloves", true, 1, "clove"], ["cardamom", true, 1, "elaichi|cardamom pod|green cardamom|black cardamom|cardamom seed", SPICE], ["nutmeg", true, 1, ""], ["saffron", true, 1, "kesar"], ["fennel", true, 1, "fennel seed|saunf", SPICE], ["fenugreek", true, 1, "fenugreek seed|methi|fenugreek leaf|kasuri methi", SPICE], ["ajwain", true, 1, "carom|carom seed", SPICE], ["nigella", true, 1, "kalonji|nigella seed"], ["star anise", true, 1, ""], ["tamarind", true, 1, "tamarind paste|imli|tamarind pulp"], ["dried mango powder", true, 1, "amchur|mango powder", SPICE], ["basil", true, 1, ""], ["parsley", true, 1, "dill|thyme|oregano|rosemary"], ["vanilla", true, 1, "vanilla extract|vanilla powder|vanilla bean", "Vanilla extract is made with alcohol: use vanilla powder if you avoid it."], ["edible camphor", true, 1, "camphor"],
  ["mustard seeds", true, 0, "mustard|mustard seed|rai|mustard powder"], ["asafoetida", true, 0, "hing|asafetida|asafoetida powder"], ["pure hing resin", true, 1, "hing resin|asafoetida resin|raw hing|whole hing", "Only the pure resin: powdered hing is mixed with flour."], ["spice mix", true, 0, "garam masala|curry powder|chaat masala|masala|panch phoron|pav bhaji masala"], ["silver leaf", null, null, "varak|vark"], ["agar agar", true, 1, "agar"], ["carob", true, 1, "carob powder|carob flour|roasted carob powder", "None of the lists we compared mentions carob. It is a pod from the bean family, used here as a fruit."], ["chocolate", null, null, "cocoa|chocolate chip|cocoa powder|cacao"], ["gelatin", false, 0, "gelatine"], ["egg", false, 0, "eggs"],
];
const WHY_NOT = { asafoetida: "asafoetida powder is mixed with flour", "spice mix": "spice mixes often contain flour, hing or mustard", "baking powder": "baking powder contains starch", "powdered sugar": "powdered sugar contains corn starch" };
// Words that describe an ingredient without changing what it is.
const PLAIN = new Set(("a an and or of the in for to with as into from at plus each about your per piece cut more extra if needed needed optional taste preferred serving garnish garnishing frying deep shallow greasing brushing rolling dusting topping tempering soaking cooking kneading " +
  "fresh freshly dried dry raw ripe unripe firm soft large medium small big thick thin long short young tender whole half halved quartered split broken crushed cracked coarse coarsely fine finely thinly thickly lengthwise crosswise very still cooled lightly well chopped sliced slice diced dice cubed cube grated shredded minced mashed peeled seeded deseeded pitted unpeeled skinned trimmed washed rinsed drained soaked boiled steamed cooked uncooked roasted toasted unroasted fried melted softened chilled cold warm hot room temperature strained pressed crumbled sieved sifted blended pureed puree ground powder powdered paste pulp juice juiced zest seed pod leaf leave stick stalk stem floret wedge strip matchstick sprig bunch handful pinch dash inch cm unsalted salted sweet sweetened unsweetened plain full fat low pure natural organic homemade store bought canned tinned tin can frozen thawed " +
  "red green yellow black white golden brown pink dark light purple new good quality clean grain free piece chunk ring round skin on off removed slit stoned shelled blanched slivered flaked flake granulated loose packed squeezed ceylon superfine extra spotty overripe floury waxy lukewarm medjool sticky separated quick chunky rough roughly firmly reserved crisp hulled mature starchy each other few all home mild sour top about cup cups tablespoon teaspoon hot ready homemade").split(" "));

const strip = (s) => String(s || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const one = (t) => t.length > 3 && !/ss$/.test(t) ? t.replace(/ies$/, "y").replace(/(oe|she|che)s$/, (m) => m.slice(0, -2)).replace(/([^s])s$/, "$1") : t;
// NFC first: otherwise the accents in "ātā" would split one word into several.
const tokens = (s) => [...String(s || "").normalize("NFC").matchAll(/\p{L}+/gu)].map((m) => ({ t: one(strip(m[0])), at: m.index, end: m.index + m[0].length }));
const norm = (s) => tokens(s).map((x) => x.t).join(" ");
const INFO = new Map(), PHRASE = new Map();
let longest = 1;
for (const [key, vegan, ek, names, caution] of FOODS) {
  INFO.set(key, { key, vegan, ek, caution: caution || null });
  for (const n of [key, ...names.split("|")].filter(Boolean)) { const p = norm(n); PHRASE.set(p, key); longest = Math.max(longest, p.split(" ").length); }
}
const plainWords = new Set([...PLAIN].map(one));
// Longest names first, so "coconut milk" is never read as milk.
function find(text) {
  const tk = tokens(text), hits = [], unknown = [];
  for (let i = 0; i < tk.length;) {
    let n = Math.min(longest, tk.length - i), key;
    for (; n; n--) if ((key = PHRASE.get(tk.slice(i, i + n).map((x) => x.t).join(" ")))) break;
    if (key) { hits.push({ key, phrase: tk.slice(i, i + n).map((x) => x.t).join(" "), at: tk[i].at, end: tk[i + n - 1].end }); i += n; }
    else { if (!plainWords.has(tk[i].t)) unknown.push(text.normalize("NFC").slice(tk[i].at, tk[i].end)); i++; }
  }
  return { hits, unknown };
}

export const BLOCK = ["onion", "onions", "garlic", "egg", "eggs", "meat", "chicken", "beef", "pork", "fish", "shrimp", "prawn", "gelatin", "gelatine", "lard", "mushroom", "mushrooms", "alcohol", "wine", "beer", "rum", "coffee", "shallot", "shallots", "leek", "leeks", "chives", "scallion", "scallions"];
export const blocked = (text) => BLOCK.filter((b) => new RegExp("\\b" + b + "\\b").test(strip(text)));

// One ingredient line: what it is, and whether it suits vegan and Ekadasi cooking.
export function look(name) {
  const { hits, unknown } = find(String(name || "")), info = hits.map((x) => INFO.get(x.key)), sure = hits.length && !unknown.length;
  const vegan = info.some((x) => x.vegan === false) ? false : sure && info.every((x) => x.vegan) ? true : null;
  const ek = info.some((x) => x.ek === 0) ? 0 : sure && info.every((x) => x.ek) ? Math.min(...info.map((x) => x.ek)) : null;
  return { keys: [...new Set(hits.map((x) => x.key))], unknown, vegan, ek };
}
// Names of finished breads ("slide in one puri") say nothing about what is in them.
const DISH = new Set(["puri", "chapati", "bread"]);
// Foods that look or sound like grain, and why they are not.
const NOT_GRAIN = { buckwheat: "Buckwheat is a seed, not a kind of wheat.", "buckwheat flour": "Buckwheat flour comes from a seed, not from wheat.", quinoa: "Quinoa is a seed, not a cereal grain.", amaranth: "Amaranth is a seed, not a cereal grain.", "almond flour": "Almond flour is ground nuts, with no grain.", "coconut flour": "Coconut flour is ground coconut, with no grain.", "water chestnut flour": "Water chestnut flour comes from a water plant, not a grain.", sago: "Sago is a starch from a palm or a root, not a grain.", arrowroot: "Arrowroot is a root starch, used in place of corn starch.", "potato starch": "Potato starch is used in place of corn starch.", "tapioca starch": "Tapioca is a root starch, used in place of corn starch." };
const list = (a) => [...new Set(a)].join(", ");
// Labels for a whole recipe. vegan and ekadasi are "yes", "no" or "unsure"; strict means every list we compared accepts it.
export function diet(r) {
  const names = (r.ingredients || []).map((g) => String(g.name || "").trim()).filter(Boolean), steps = (r.steps || []).join("\n");
  const seen = names.map((n) => ({ n, ...look(n) })), keys = new Set(seen.flatMap((x) => x.keys));
  const out = { vegan: "yes", ekadasi: "yes", strict: false, veganWhy: "", ekadasiWhy: "", cautions: [], because: [] };
  if (!names.length) return { ...out, vegan: "unsure", ekadasi: "unsure", veganWhy: "No ingredients yet", ekadasiWhy: "No ingredients yet" };
  const bad = blocked(names.join(" ") + " " + steps);
  if (bad.length) return { ...out, vegan: "unsure", ekadasi: "no", veganWhy: "Contains " + list(bad), ekadasiWhy: "Contains " + list(bad) };
  // Foods named in the method but missing from the ingredients. "Milk" is fine if the ingredient is coconut milk.
  const words = seen.map((x) => " " + norm(x.n) + " ");
  const extra = find(steps).hits.filter((x) => !DISH.has(x.key) && !keys.has(x.key) && !words.some((w) => w.includes(" " + x.phrase + " "))).map((x) => INFO.get(x.key));
  const judge = (isBad, isOpen, extraBad) => {
    const no = seen.filter(isBad), open = seen.filter(isOpen), ex = extra.filter(extraBad).map((x) => x.key);
    if (no.length) return ["no", "Contains " + list(no.map((x) => x.n))];
    if (open.length) return ["unsure", "Not sure about: " + list(open.map((x) => x.unknown.length ? x.unknown.join(" ") : x.n))];
    if (ex.length) return ["unsure", `The method mentions ${list(ex)}, which isn't in the ingredients`];
    return ["yes", ""];
  };
  [out.vegan, out.veganWhy] = judge((x) => x.vegan === false, (x) => x.vegan === null, (x) => x.vegan === false);
  [out.ekadasi, out.ekadasiWhy] = judge((x) => x.ek === 0, (x) => x.ek === null, (x) => x.ek === 0);
  if (out.ekadasi === "no") { const k = [...keys].find((x) => WHY_NOT[x]); if (k) out.ekadasiWhy += ` (${WHY_NOT[k]})`; }
  if (out.ekadasi === "yes") {
    out.strict = seen.every((x) => x.ek === 2) && extra.every((x) => x.ek === 2);
    out.because = ["It has no grains, beans, peas or lentils, and no powders that are usually mixed with flour.", ...[...keys].map((k) => NOT_GRAIN[k]).filter(Boolean)];
    const differ = [...new Set([...keys, ...extra.map((x) => x.key)])].filter((k) => INFO.get(k).ek === 1);
    out.because.push(differ.length ? `At least one of the lists we compared leaves out, questions or doesn't mention: ${differ.join(", ")}.` : "None of the lists we compared leaves out any of its ingredients.");
    out.cautions = [...new Set([...keys].map((k) => INFO.get(k).caution).filter(Boolean))];
  }
  return out;
}

// ---------- changing an ingredient ----------
// [new ingredient, amount compared with the old one, what to know]. null = can be left out.
const S = {
  ghee: [["coconut oil", 0.9], ["sunflower oil", 0.9], ["olive oil", 0.9]], butter: [["coconut oil", 0.8], ["olive oil", 0.8], ["ghee", 0.8]],
  milk: [["coconut milk", 1, "Coconut milk tastes of coconut and can split if boiled hard: simmer it gently."], ["almond milk", 1, "Thinner than milk, so it needs longer to thicken."], ["cashew milk", 1]],
  yogurt: [["cashew cream", 0.8, "Add a squeeze of lemon for the sourness of yogurt."], ["coconut yogurt", 1, "Check the pack: shop-bought ones often contain starch."]], buttermilk: [["cashew milk", 1, "Add a squeeze of lemon for sourness."]],
  paneer: [["firm tofu", 1, "Press it well and fry gently."], ["boiled potato", 1, "Add near the end so the pieces stay whole."]], cream: [["coconut cream", 1], ["cashew cream", 1]], khoya: [["almond flour", 0.8, "Gives a grainier sweet. Add a little coconut cream if dry."]], "milk powder": [["almond flour", 0.8, "Gives a grainier sweet."]],
  "condensed milk": [["coconut condensed milk", 1]], honey: [["jaggery", 1], ["maple syrup", 1]], "soy milk": [["almond milk", 1]], "oat milk": [["almond milk", 1]], tofu: [["paneer", 1], ["boiled potato", 1]], "coconut milk": [["milk", 1], ["cashew milk", 1]], "coconut oil": [["ghee", 1], ["sunflower oil", 1], ["olive oil", 1]], "sunflower oil": [["coconut oil", 1], ["ghee", 1], ["olive oil", 1]], oil: [["sunflower oil", 1], ["coconut oil", 1], ["ghee", 1]],
  rice: [["buckwheat groats", 1, "Cooks faster than rice and is softer. Start with 1.75 cups of liquid per cup."], ["quinoa", 1, "Rinse well. Use 2 cups of liquid per cup and cook about 15 minutes."]],
  "rice flour": [["water chestnut flour", 1], ["arrowroot", 0.7]], flour: [["buckwheat flour", 1, "Buckwheat dough has no stretch. Knead in some mashed potato to bind it and roll it a little thicker."], ["amaranth flour", 1, "Knead in some mashed potato to bind it."]], semolina: [["buckwheat grits", 1, "Roast gently and add the liquid a little at a time."]], vermicelli: [["sago", 1, "Soak the sago first and cook until clear."]], "flattened rice": [["soaked sago", 1, "Soak the sago until soft and drain it well."]], corn: [["sweet potato", 1]], cornmeal: [["arrowroot", 0.7]],
  "chickpea flour": [["water chestnut flour", 1, "Makes a crisper, darker batter. Mix it a little thicker."], ["buckwheat flour", 1]], chickpeas: [["boiled potato", 1, "Needs much less cooking than chickpeas."]], "chana dal": [["peanuts", 1]], "mung dal": [["pumpkin", 2, "Turns the dish into a vegetable soup or stew. Use about half the water."]], "toor dal": [["pumpkin", 2, "Turns the dish into a vegetable soup or stew. Use about half the water."]], lentils: [["pumpkin", 2, "Turns the dish into a vegetable soup or stew. Use about half the water."]], "mung beans": [["peanuts", 0.7, "Boil the peanuts until soft."]], "urad dal": [["peanuts", 1]], "kidney beans": [["boiled potato", 1, "Needs much less cooking than beans."]], beans: [["boiled potato", 1]], peas: [["zucchini", 1, "Add it later than you would the peas: it cooks quickly."], ["capsicum", 1]], "green beans": [["zucchini", 1, "Add it later: it cooks quickly."]],
  "baking powder": [["corn-free baking powder", 1]], "mustard seeds": [["cumin seeds", 1], null], asafoetida: [null, ["grated ginger", 2]], "spice mix": [["ground coriander", 0.5], null], "sesame seeds": [["peanuts", 1], ["pumpkin seeds", 1]], "mustard oil": [["sunflower oil", 1]], "sesame oil": [["peanut oil", 1]], "powdered sugar": [["sugar", 1, "Grind it fine at home."]], "corn oil": [["sunflower oil", 1]], "soybean oil": [["sunflower oil", 1]],
  salt: [["rock salt", 1]], cumin: [["black pepper", 0.5], ["fennel seeds", 1]], chilli: [["black pepper", 1], null], tomato: [["green mango", 0.5], ["pumpkin", 1, "Add a squeeze of lemon for sourness."]], "coriander leaves": [["mint leaves", 0.5], null], sugar: [["jaggery", 1], ["maple syrup", 0.8]], jaggery: [["sugar", 1]], potato: [["sweet potato", 1], ["pumpkin", 1]], eggplant: [["zucchini", 1]], cauliflower: [["broccoli", 1], ["potato", 1]], spinach: [["chopped cabbage", 1]], flaxseed: [["ground chia seeds", 1, "Let it stand 10 minutes, as you would flaxseed."]],
  egg: [["ground flaxseed", 1, "Mix each tablespoon with 3 tbsp of water and wait 10 minutes.", "tbsp"], ["mashed banana", 0.25, "Tastes of banana and makes a moist, denser bake.", "cup"], ["unsweetened applesauce", 0.25, "Makes a moist, denser bake.", "cup"], ["yogurt", 0.25, "", "cup"]], cashews: [["almonds", 1], ["pumpkin seeds", 1]], almonds: [["cashews", 1], ["pumpkin seeds", 1]], peanuts: [["cashews", 1], ["pumpkin seeds", 1]], zucchini: [["squash", 1], ["bottle gourd", 1]],
};
// Foods a dish is built on. Another food in their place needs another method, so "make it Ekadasi" never swaps these by itself.
const MAIN = new Set(["rice", "flattened rice", "vermicelli", "chickpeas", "chana dal", "mung dal", "toor dal", "lentils", "mung beans", "kidney beans", "beans", "oats", "corn"]);
export const swapsFor = (name) => { const { keys } = look(name); return keys.length === 1 ? (S[keys[0]] || []).map((s) => s ? { to: s[0], ratio: s[1], note: s[2] || "", unit: s[3], ...look(s[0]) } : { to: null }) : []; };
// Put the new name wherever the method named the old ingredient, unless another ingredient still is that food.
export function renameInSteps(steps, oldName, newName, ingredients) {
  const was = look(oldName).keys, still = new Set(ingredients.flatMap((g) => look(g.name).keys)), gone = was.filter((k) => !still.has(k));
  if (!newName.trim() || was.length !== 1 || !gone.length) return steps;
  return steps.map((s) => { s = s.normalize("NFC"); return find(s).hits.filter((x) => x.key === gone[0]).reverse().reduce((t, x) => {
    const lead = t.slice(0, x.at), first = newName.split(" ")[0] + " "; // "melted ghee" becomes "melted coconut oil", not "melted melted"
    return (lead.endsWith(" " + first) ? lead.slice(0, -first.length) : lead) + newName + t.slice(x.end);
  }, s); });
}
// Lines with choices ("ghee or coconut oil"): picks is { line number: option number }, 0 being the line as written.
export function choose(r, picks) {
  for (const [i, n] of Object.entries(picks || {})) {
    const g = r.ingredients[i], a = n > 0 && g?.alts?.[n - 1]; if (!a) continue;
    const ingredients = r.ingredients.map((x, j) => j === +i ? { ...x, q: a.q, unit: a.unit, name: a.name } : x);
    r = { ...r, ingredients, steps: renameInSteps(r.steps || [], g.name, a.name, ingredients) };
  }
  return r;
}
// The choices that come closest to what someone asked for: { vegan, ekadasi, strict }.
export function bestPicks(r, want) {
  const picks = {}, fits = (x) => (!want.vegan || x.vegan === true) && (!(want.ekadasi || want.strict) || x.ek >= (want.strict ? 2 : 1));
  (r.ingredients || []).forEach((g, i) => { if (!g.alts?.length || fits(look(g.name))) return; const n = g.alts.findIndex((a) => fits(look(a.name))); if (n >= 0) picks[i] = n + 1; });
  return picks;
}
export const suits = (d, want) => (!want.vegan || d.vegan === "yes") && (!want.ekadasi || d.ekadasi === "yes") && (!want.strict || (d.ekadasi === "yes" && d.strict));
const tidy = (n) => Math.round(n * 100) / 100;
// Change one line of a recipe. to = null leaves the ingredient out.
export function swap(r, i, s) {
  const old = r.ingredients[i], ingredients = r.ingredients.map((g, j) => j === i && s.to ? { ...g, q: g.q === "" || g.q == null ? g.q : tidy(parseFloat(String(g.q).replace(",", ".")) * (s.ratio || 1)) || g.q, name: s.to, ...(s.unit ? { unit: s.unit } : {}) } : { ...g }).filter((g, j) => j !== i || s.to);
  return { ...r, ingredients, steps: s.to ? renameInSteps(r.steps, old.name, s.to, ingredients) : r.steps };
}
// Make a whole recipe "vegan" or "ekadasi". Keeps the other label where it can. Returns what changed and what it could not solve.
export function convert(r, goal) {
  const fits = (x, g) => g === "vegan" ? x.vegan === true : x.ek > 0, other = goal === "vegan" ? "ekadasi" : "vegan", keep = diet(r)[other] === "yes";
  const changed = [], stuck = [], notes = [];
  r = { ...r, ingredients: r.ingredients.map((g) => ({ ...g })) };
  for (let i = 0; i < r.ingredients.length; i++) {
    const name = r.ingredients[i].name; if (!name?.trim() || fits(look(name), goal)) continue;
    if (look(name).keys.some((k) => MAIN.has(k))) { stuck.push(name); continue; }
    const has = new Set(r.ingredients.flatMap((g, j) => j === i ? [] : look(g.name).keys));
    let ok = swapsFor(name).filter((s) => !s.to || fits(s, goal));
    if (ok.some((s) => !s.to)) {
      const key = look(name).keys[0], clean = r.steps.every((t) => !find(dropMention(t, key)).hits.some((x) => x.key === key));
      ok = ok.filter((s) => s.to ? !clean || !has.has(s.keys[0]) : clean); // leave it out only if the method still reads well
      if (clean && !ok.length) ok = [{ to: null }];
    }
    const s = (keep && ok.find((x) => !x.to || fits(x, other))) || ok[0];
    if (!s) { stuck.push(name); continue; }
    r = swap(r, i, s); changed.push(s.to ? `${name} → ${s.to}` : `left out ${name}`); if (s.note) notes.push(`${s.to[0].toUpperCase() + s.to.slice(1)}: ${s.note}`);
    if (!s.to) { const k = look(name).keys[0]; r.steps = r.steps.map((t) => dropMention(t, k)); i--; }
  }
  return { recipe: r, changed, stuck, notes };
}
// "Add the cumin, asafoetida and ginger" without the asafoetida.
export function dropMention(text, key) {
  for (const x of find(text).hits.filter((x) => x.key === key).reverse()) {
    const a = text.slice(0, x.at), b = text.slice(x.end);
    if (/[,.:]\s+(and )?\w+ the $/.test(a) && /^, (then )?/.test(b)) text = a.replace(/(and )?\w+ the $/, "") + b.replace(/^, (then )?/, "");   // pop the X, then add
    else if (/,\s*$/.test(a) && /^\s*,/.test(b)) text = a.replace(/,\s*$/, "") + b;                                 // a, X, b
    else if (/,\s*$/.test(a) && /^\s+and\s/.test(b)) text = a.replace(/,\s*$/, "") + b;                          // a, X and b
    else if (/\sand\s+(the\s+)?$/.test(a)) { const c = a.replace(/\sand\s+(the\s+)?$/, ""), j = c.lastIndexOf(", "); text = (j > -1 && !/[.;:]/.test(c.slice(j)) && !/^, (then |and )?(add|stir|cook|pour|fry|heat|mix|toss|put|let|boil|simmer|pop|sizzle|blend|whisk|season|turn|cover)\b/i.test(c.slice(j)) ? c.slice(0, j) + " and " + c.slice(j + 2) : c) + b; } // a, b and X
    else if (/^\s*(,|and\s)/.test(b)) text = a + b.replace(/^\s*(,|and\s)\s*/, "");                              // X, b or X and b
  }
  return text.replace(/(: |\. )([a-z])/g, (m, p, c) => p === ": " ? p + c.toUpperCase() : m);
}

// ---------- egg alternatives ----------
// Amounts replace one large egg. Home amounts follow King Arthur Baking and UW-Madison Extension (the vinegar one is a
// long-used home method). Store products: ingredients read on maker or shop pages on 2027-01-01; they change, so packs win.
// vegan: true or false. ek: "yes", "care" (read the note), "no". Fields: name, amount, best for, vegan, ek, note.
const E = (name, amount, best, vegan, ek, note) => ({ name, amount, best, vegan, ek, note });
export const EGGS = [
  ["Probably at home", "Everyday foods that bind, moisten or lift.", [
    E("Ground flaxseed", "1 tbsp + 3 tbsp water, rest 10 minutes", "Cookies, muffins, quick breads", true, "yes", "Slightly nutty. Too heavy for light sponge cakes."),
    E("Ground chia seeds", "1 tbsp + 3 tbsp water, rest 10 minutes", "Cookies, muffins, quick breads", true, "yes", "Leaves small specks."),
    E("Mashed ripe banana", "¼ cup", "Muffins, pancakes, loaf cakes", true, "yes", "Tastes of banana."),
    E("Unsweetened applesauce", "¼ cup", "Muffins, cakes, quick breads", true, "yes", "Mild taste. Makes a moist, denser bake."),
    E("Pumpkin purée", "¼ cup", "Quick breads, spiced cakes", true, "yes", "Adds color. Use plain pumpkin, not pie filling."),
    E("Plain yogurt", "¼ cup", "Cakes and muffins", false, "yes", "Gives a tender crumb. Plain yogurt without added starch."),
    E("Nut butter", "3 tbsp", "Brownies, cookies, dense bakes", true, "yes", "Use pure almond, cashew or peanut butter."),
    E("Arrowroot, potato or tapioca starch", "2 tbsp + 3 tbsp water", "Cookies, quick breads", true, "care", "Buy pure starch. Corn starch works too, but not on Ekadasi."),
    E("Sparkling water", "¼ cup", "Light cakes and cupcakes", true, "yes", "Mix in last and bake at once."),
    E("Baking soda and lemon juice or vinegar", "1 tsp soda + 1 tbsp lemon juice or vinegar", "Light cakes", true, "care", "Lifts but does not bind. On Ekadasi use lemon juice, and note that some lists avoid baking soda."),
    E("Baking powder, water and oil", "2 tsp + 2 tbsp water + 1 tbsp oil", "Light, fluffy cakes", true, "no", "Most baking powder contains corn starch. A corn-free one can be used on Ekadasi."),
    E("Silken tofu, blended", "¼ cup", "Dense cakes, quick breads", true, "no", "Made from soybeans."),
    E("Chickpea water (aquafaba)", "3 tbsp, whipped", "Meringues, brownies, cookies", true, "no", "The liquid from cooked chickpeas."),
  ]],
  ["From the store", "Powders sold as egg replacers. Recipes for these change, so read the pack.", [
    E("Bob's Red Mill Egg Replacer", "1 tbsp + 2 tbsp water, rest 1 minute", "Cookies, cakes, quick breads", true, "care", "Potato starch, tapioca flour, baking soda, psyllium. No grain or beans listed, but some lists avoid starches and baking soda."),
    E("Ener-G Egg Replacer", "1½ tsp + water as the pack says", "Cookies, cakes", true, "care", "Potato starch, tapioca flour, mineral leavening, cream of tartar, cellulose. No grain or beans listed."),
    E("Orgran No Egg", "As the pack says", "Cakes and baking", true, "care", "Potato starch, tapioca starch, calcium carbonate, citric acid, methylcellulose. No grain or beans listed."),
    E("Any other brand", "As the pack says", "See the pack", null, "care", "Look for egg white, milk, soy, pea, chickpea, corn or wheat, and for onion or garlic."),
  ]],
  ["Not offerable", "Sold as egg-free, but not for our kitchens.", [
    E("JUST Egg (liquid)", "Don't use", "", true, "no", "Lists dehydrated onion, as well as mung beans and soy."),
  ]],
];
