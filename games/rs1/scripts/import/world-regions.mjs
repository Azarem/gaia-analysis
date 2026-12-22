// The world map's region screens that have a map of their own: [map_number, scene slug, towns on the screen].
// Town names from the region text at $19:8040 (town_blocks_mapNN), English names as in jp/groups.json.
export const WORLD = [
    [0x00, 'melvir', 'Melvir, Mazewood, Aurefont, Bayre Plateau'],
    [0x01, 'loban', 'Loban, Bayre Plateau, Bruelle, Iron Rock'],
    [0x02, 'coral_sea', 'Aron Isle, Pirates\' Coast, Coral Sea, Mask Isle, Kanto Isle, Melvir, Rigau Isle'],
    [0x03, 'godongo', 'Godongo, Jungle, Oapu, Coral Sea'],
    [0x04, 'jelton', 'Coral Sea, Jelton, Mt. Tomae, Plains'],
    [0x08, 'weston', 'Jewel Beast, Cave, Dungeon, two villages, Weston, Vampire, New Road'],
    [0x09, 'estamir', 'Estamir, Dradore, Copper Pass, Tarmitta, Assassins\' Guild, Lake Malar'],
    [0x0B, 'mirsaburg', 'Copper Pass, Mirsaburg, Monsters, Weiserheim, Constance, Eugenstadt, Theodore'],
    [0x0C, 'region_0c', 'no towns'],
    [0x0D, 'northpoint', 'Northpoint, Kaklim Desert'],
    [0x0E, 'old_castle', 'Kaklim Desert, Old Castle, Uro, Galessa Steppes'],
    [0x0F, 'crystal_city', 'Galessa Steppes, Mt. Scurve, Crystal City, Crystal Lake, Altours, Isthmus, Yeoville, Estamir'],
];
