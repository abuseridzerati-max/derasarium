import type { MemoryHeistPhotoId } from "@derasarium/shared";

// Coordinates refer to the original 3:2 photographs, before letterboxing.
// Order each clue from a broad visual cue to a more precise detail.
type Clue = readonly [prompt: string, correct: string, a: string, b: string, c: string, x: number, y: number, radius: number];
type Case = { title: string; clues: readonly [Clue, Clue, Clue] };

export const PHOTOS = {
  "case-workbench": { title: "The workbench", clues: [
    ["Which tool lay between the pliers and the wrench?", "Hammer", "Handsaw", "Rake", "Paint roller", .5,.5,167],
    ["Which tool had the bright red handle?", "Screwdriver", "Hammer", "Pliers", "Wrench", .78,.31,108],
    ["What lay below the hammer, between the handles?", "Tape measure", "Padlock", "Paint tin", "Pencil", .44,.69,75],
  ] },
  "case-palette": { title: "The art studio", clues: [
    ["What stood beside the colored pencils?", "Paintbrushes", "Scissors", "A stapler", "A ruler", .34,.74,105],
    ["Which pair of paint colors was on the right?", "Green and yellow", "Blue and red", "Green and white", "Orange and blue", .79,.73,160],
    ["How many sharpened colored pencils were there?", "3", "2", "4", "5", .49,.76,96],
  ] },
  "case-pasta": { title: "Dinner prep", clues: [
    ["What shape was the dry pasta?", "Bow ties", "Shells", "Spirals", "Tubes", .32,.25,136],
    ["What was in the white bowl?", "Olives", "Grapes", "Peas", "Cherries", .74,.82,108],
    ["Where was the glass of oil?", "Upper left", "Upper right", "Lower left", "Lower right", .1,.34,94],
  ] },
  "case-picnic": { title: "The picnic hamper", clues: [
    ["What pattern was on the folded napkins?", "Checks", "Stripes", "Dots", "Flowers", .64,.78,129],
    ["Which utensils were grouped on the far right?", "Forks", "Spoons", "Chopsticks", "Tongs", .64,.26,108],
    ["Where were the plates strapped in?", "Lower left", "Upper left", "Upper right", "Lower right", .34,.74,105],
  ] },
  "case-memo": { title: "The notice desk", clues: [
    ["What color were the sticky notes?", "Yellow", "Blue", "Orange", "White", .68,.32,117],
    ["Which items were clustered along the top?", "Binder clips", "Rubber bands", "Thumbtacks", "Erasers", .42,.17,124],
    ["Which way did the pencil tip point?", "Upper right", "Lower right", "Upper left", "Lower left", .24,.54,96],
  ] },
  "case-breakfast": { title: "Room service", clues: [
    ["What was behind the plate?", "Woven basket", "Wooden crate", "Glass jar", "Backpack", .44,.42,141],
    ["What was on the small plate?", "A pastry", "An egg", "A banana", "A sandwich", .48,.83,86],
    ["What stood immediately to the right of the juice glass?", "A mug", "A silver pot", "A vase", "A bottle", .72,.71,81],
  ] },
  "case-windows": { title: "High above the city", clues: [
    ["How many workers hung on the building?", "3", "2", "4", "5", .5,.52,243],
    ["What were the workers suspended from?", "Ropes", "Ladders", "A platform", "A crane basket", .5,.37,167],
    ["What pattern did the windows form?", "A grid", "Circles", "Zigzags", "Diamonds", .46,.25,145],
  ] },
  "case-promenade": { title: "A walk in the park", clues: [
    ["What pattern did the person on the left wear?", "Stripes", "Dots", "Flowers", "Checks", .52,.47,119],
    ["Which person wore the red skirt?", "Right", "Left", "Both", "Neither", .7,.7,115],
    ["What was hanging at the left person's hip?", "Black handbag", "Blue backpack", "Red handbag", "Woven basket", .42,.75,75],
  ] },
  "case-peloton": { title: "Morning ride", clues: [
    ["How were the people traveling?", "Bicycles", "Scooters", "Skateboards", "Motorcycles", .37,.65,188],
    ["What did the nearest riders wear on their heads?", "Helmets", "Sun hats", "Wool hats", "Nothing", .35,.34,112],
    ["Where was the nearest rider with a bright pink stripe?", "Left foreground", "Right foreground", "Center foreground", "Far right sidewalk", .22,.55,101],
  ] },
  "case-project": { title: "The planning meeting", clues: [
    ["What device was between the two people?", "Laptop", "Tablet", "Mixer", "Camera", .5,.7,175],
    ["What pattern was on the green top?", "Flowers", "Stripes", "Checks", "Spots", .25,.23,115],
    ["Which color was the pointing person's sleeve?", "White", "Yellow", "Green", "Black", .9,.18,102],
  ] },
  "case-shore": { title: "The beach shoot", clues: [
    ["What was the person holding up to his face?", "Camera", "Binoculars", "Phone", "Map", .55,.29,83],
    ["Which direction did the photographer face?", "Right", "Left", "Toward you", "Directly away", .53,.34,110],
    ["What was on the photographer's feet?", "Nothing", "Sandals", "Sneakers", "Boots", .56,.84,94],
  ] },
  "case-bicycle": { title: "The courtyard", clues: [
    ["What was the person with the blue cap holding?", "Bicycle", "Stroller", "Scooter", "Suitcase", .72,.53,125],
    ["What color was the bicycle frame?", "Green", "Red", "Silver", "Yellow", .7,.49,86],
    ["What color was the person's headwear?", "Blue", "Red", "Orange", "White", .75,.36,51],
  ] },
} as const satisfies Record<MemoryHeistPhotoId, Case>;

export const PHOTO_IDS = Object.keys(PHOTOS) as (keyof typeof PHOTOS)[];
export function isPhoto(id: string): id is keyof typeof PHOTOS {
  return Object.hasOwn(PHOTOS, id);
}
