// Everything you may want to edit later: categories, reference outfits,
// suggested notes, descriptive words and SOP reminders.

window.MIN_WORDS = 30;

window.CATS = {
  "BODY PART": { key: "BODY", subs: ["Deformation", "Extra body part", "Body part missing or incomplete", "Other"] },
  "CLOTHING":  { key: "CLOTHING", subs: ["Main costume part missing", "Clothing damage, deformation, or duplication", "Clothing in the wrong position", "Abnormal chest exposure", "Other"] },
  "OVERALL":   { key: "OVERALL", subs: ["Fake person or empty outfit", "Other"] }
};

window.SHORT = {
  "Body part missing or incomplete": "Missing / incomplete",
  "Main costume part missing": "Main part missing",
  "Clothing damage, deformation, or duplication": "Damage / deform / dup",
  "Clothing in the wrong position": "Wrong position",
  "Abnormal chest exposure": "Chest exposure",
  "Fake person or empty outfit": "Fake person / empty"
};

// Reference outfits shown under the CLOTHING category.
window.REFS = [
  { id: 1, name: "Racing suit",       img: "images/ref-1-racing-suit.png" },
  { id: 2, name: "Fairy gown",        img: "images/ref-2-fairy-gown.png" },
  { id: 3, name: "Sequin fringe suit", img: "images/ref-3-sequin-fringe-suit.png" },
  { id: 4, name: "Astronaut suit",    img: "images/ref-4-astronaut-suit.png" },
  { id: 5, name: "Cream coat & sunglasses", img: "images/ref-5-cream-coat-sunglasses.png" },
  { id: 6, name: "Gold snakeskin & fur coat", img: "images/ref-6-gold-snakeskin-fur-coat.png" },
  { id: 7, name: "Orange racing suit & goggles", img: "images/ref-7-orange-racing-suit-goggles.png" },
  { id: 8, name: "White astronaut suit", img: "images/ref-8-white-astronaut-suit.png" }
];

// The "+ conclusion" button.
window.CLOSE = {
  "BODY PART|Deformation": "This proves the body part is deformed.",
  "BODY PART|Extra body part": "This proves there is an extra body part in this case.",
  "BODY PART|Body part missing or incomplete": "This proves there is body part missing in this case.",
  "BODY PART|Other": "Hence, body part other.",
  "CLOTHING|Main costume part missing": "This proves main costume part missing in this case.",
  "CLOTHING|Clothing damage, deformation, or duplication": "This proves clothing damage, deformation, or duplication here.",
  "CLOTHING|Clothing in the wrong position": "This proves clothing in the wrong position in this case.",
  "CLOTHING|Abnormal chest exposure": "This proves abnormal chest exposure in this case.",
  "CLOTHING|Other": "Hence, clothing other.",
  "OVERALL|Fake person or empty outfit": "This proves fake person or empty outfit in this case.",
  "OVERALL|Other": "Hence, overall other."
};

// Descriptive words per category.
window.WORDS = {
  "BODY PART": ["warped", "distorted", "stretched", "twisted", "melted", "fused", "bent unnaturally", "elongated", "merged", "incomplete", "completely missing", "extra", "cut off", "only four fingers", "no visible"],
  "CLOTHING": ["dragged", "merged", "duplicated", "floating", "too low", "misaligned", "stretched", "torn", "glitchy", "unnatural", "unchanged", "overlapping", "covering the eyes", "not wearing it", "replaced"],
  "OVERALL": ["empty", "mannequin-like", "hollow", "no person at all", "costume only", "floating costume", "background shows through", "full costume", "dark padding only"]
};

window.SOP = {
  "Body part": [
    "Assess body parts using only Output and Reference.",
    "Check hands, fingers, arms, legs, and chest-to-waist.",
    "Separate body parts from costume decorations.",
    "Blur alone is not an anatomical problem; if blur blocks confirmation, skip that area and check the rest.",
    "Arm missing together with its sleeve = Body part problem."
  ],
  "Clothing": [
    "Check only the hat, shoulder parts, and upper-body clothing (including sleeves). Never label below the waist.",
    "Thresholds: over 5% hat duplication; over 10% costume damage from handheld clothing intersecting. Use the TCS area tool when hard to judge.",
    "Do not label Main costume part missing if at least one person is fully dressed.",
    "Boundary cases (e.g. arm vs. sleeve): explain why the chosen label is correct."
  ],
  "All notes": [
    "State what the problem is and why it matches the label.",
    "Be specific: name the feature or area that changed. \"Looks different\" is not enough.",
    "30 words minimum (more is fine)."
  ]
};

// Suggested notes. [Brackets] are the parts you replace.
window.BUILTIN = {};
(function () {
  function T(c, s, text, note) {
    const k = c + "|" + s;
    (BUILTIN[k] = BUILTIN[k] || []).push({ cat: c, sub: s, text: text, note: note || "", builtin: true });
  }
  T("BODY PART","Deformation","Both hands look [warped] and unnatural, as if stretched by something. This proves the body part is abnormal and deformed, hence body part deformation.");
  T("BODY PART","Deformation","The [left hand] has only [four fingers] where five should be visible, which proves the body part is deformed. Hence, body part deformation.");
  T("BODY PART","Deformation","The [arm] is [twisted] unnaturally at the [elbow], which proves the body part is deformed. Hence, body part deformation.");
  T("BODY PART","Extra body part","At the [bottom right] there is an extra [whole arm] with visible fingers, which proves there is an extra body part in this case.");
  T("BODY PART","Extra body part","A sudden [extra hand] appears at the [location] of the person, with clear fingers, so this proves it is an extra body part.");
  T("BODY PART","Body part missing or incomplete","On the [left] side of the person, where the [arm] should be visible, it is completely missing. This proves there is body part missing in this case.");
  T("BODY PART","Body part missing or incomplete","The focal person has no visible [legs] at all and they are completely missing; only the background shows through. This proves body part missing.");
  T("BODY PART","Body part missing or incomplete","The [right hand] is completely missing, with no hand at all and only a sleeve fragment left. This proves body part missing, not a missing sleeve.");
  T("BODY PART","Other","The [area] shows [clear anatomical problem] that fits no other body part label, and it is clearly visible, not caused by blur. Hence, body part other.");
  T("CLOTHING","Main costume part missing","The [left arm] has no costume sleeve at all and shows only the original clothes. This proves main costume part missing in this case.","Not if someone is fully dressed");
  T("CLOTHING","Main costume part missing","The [yellow glasses] on the head are completely missing and no [hat] is visible at all, which proves main costume part missing.");
  T("CLOTHING","Clothing damage, deformation, or duplication","On the top of the [hat] there is a visible duplicated part exceeding five percent, which proves clothing duplication in this case.","Hat duplication > 5%");
  T("CLOTHING","Clothing damage, deformation, or duplication","The [vest] is missing and the [coat] replaced it, looking merged and unnatural, which proves clothing deformation in this case.");
  T("CLOTHING","Clothing damage, deformation, or duplication","The [pink glitter] from the hat sits across the person's [eyebrows], which is unnatural and too low. This proves clothing deformation.");
  T("CLOTHING","Clothing damage, deformation, or duplication","The [held fabric] suddenly merges into the Reference costume on the [chest], exceeding ten percent, which proves clothing deformation in this case.","Handheld intersection > 10%");
  T("CLOTHING","Clothing damage, deformation, or duplication","The [hat] looks [warped] and unnatural compared with Reference, which proves clothing damage, deformation here.");
  T("CLOTHING","Clothing in the wrong position","Both eyes are completely covered by the [hat], which should not sit this low. This proves clothing in the wrong position in this case.");
  T("CLOTHING","Clothing in the wrong position","The [hat brim] is floating away from the head and looks very unnatural, which proves clothing in the wrong position.");
  T("CLOTHING","Clothing in the wrong position","The [hand] overlaps through the [hat], which proves clothing in the wrong position in this case.");
  T("CLOTHING","Clothing in the wrong position","The [sleeve] sits at the bottom while the [hand] is at the top, an unnatural connection. This proves clothing in the wrong position.");
  T("CLOTHING","Abnormal chest exposure","The [upper-body clothing] exposes the [chest] far more than Reference, where it is covered. This proves abnormal chest exposure in this case.");
  T("CLOTHING","Other","The [hat/shoulder/upper-body clothing] shows [specific change] versus Reference that fits no other clothing label. Hence, clothing other.");
  T("OVERALL","Fake person or empty outfit","On the [right] side there is a costume with no person inside, just like a mannequin. This proves fake person or empty outfit.");
  T("OVERALL","Fake person or empty outfit","The focal person is the girl with [glasses], but a costume appears in the background instead, which proves fake person in this case.");
  T("OVERALL","Fake person or empty outfit","At the front a full costume is visible but no person is present at all, which proves fake person or empty outfit.");
  T("OVERALL","Fake person or empty outfit","Reference shows the [astronaut suit] with helmet, but Output shows only [dark inner padding] in the helmet opening, so the suit looks empty. This proves empty outfit.");
  T("OVERALL","Other","The [area] shows [specific change] compared with Reference that is not a fake person or empty outfit. Hence, overall other.");
})();
