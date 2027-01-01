// The colours of the teams, and the colorblind mode of the game: one colour for each of the two teams and one for a ball that nobody has touched.
import { SPECTATORS } from './match.js';

// the colour of a team's planes and fields, and the lighter one of its names
const TEAMS = {
	2: { name: 'Spectators', field: '#808080', colour: '#c0c0c0' },
	3: { name: 'Red', field: '#ab050d', colour: '#d8101a' },
	4: { name: 'Blue', field: '#1e3ace', colour: '#3f63ff' },
	5: { name: 'Green', field: '#008005', colour: '#00a507' },
	6: { name: 'Yellow', field: '#f0a614', colour: '#f0a614' },
	7: { name: 'Orange', field: '#ef5f00', colour: '#ef5f00' },
	8: { name: 'Purple', field: '#7300d6', colour: '#9a2bff' },
	9: { name: 'Azure', field: '#5d8aa8', colour: '#5d8aa8' },
	10: { name: 'Pink', field: '#e67676', colour: '#e67676' },
	11: { name: 'Brown', field: '#622600', colour: '#a34a10' },
};
const FIRST = 3, BROWN = 11;
export const isTeam = number => number in TEAMS;
export const COLOURS = Object.entries(TEAMS).filter(([number]) => number >= FIRST).map(([number, { name, field }]) => ({ number: Number(number), name, field }));

// how far two colours are apart for the eyes that tell them apart the least, in the order of the teams; these are the game's numbers
const APART = [[], [43], [4, 20], [28, 57, 13], [17, 55, 2, 10], [28, 2, 32, 39, 31], [35, 20, 11, 33, 32, 20], [18, 44, 11, 10, 6, 29, 20], [2, 43, 16, 41, 25, 17, 39, 27]];
const apart = (a, b) => (a === b ? 0 : APART[Math.max(a, b) - FIRST][Math.min(a, b) - FIRST]);

// ball 0: the colour that differs most from both teams. Blue stays blue and red becomes orange
const KEPT = 'teamColours';
let chosen = { on: false, left: 7, right: 4, ball: 0 };
try {
	const { on, left, right, ball } = JSON.parse(localStorage.getItem(KEPT)) ?? {};
	const colour = number => Number.isInteger(number) && number >= FIRST && isTeam(number);
	if (colour(left) && colour(right) && left !== right && (ball === 0 || (colour(ball) && ball !== left && ball !== right))) chosen = { on: on === true, left, right, ball };
} catch {}

const told = [];
export const onColours = tell => told.push(tell);
export const choice = () => ({ ...chosen, ballSeen: ballColour() });
// brown can't be seen on dark maps
const ballColour = () => chosen.ball || COLOURS.map(({ number }) => number).filter(number => number !== BROWN)
	.reduce((best, number) => (Math.min(apart(number, chosen.left), apart(number, chosen.right)) > Math.min(apart(best, chosen.left), apart(best, chosen.right)) ? number : best));

// a colour that is taken already makes the two change places
export function choose(what, value) {
	const before = chosen, was = what === 'ball' ? ballColour() : chosen[what];
	chosen = { ...chosen, [what]: value };
	if (what !== 'on' && value) for (const other of ['left', 'right', 'ball']) if (other !== what && before[other] === value) chosen[other] = was;
	try {
		localStorage.setItem(KEPT, JSON.stringify(chosen));
	} catch {}
	for (const tell of told) tell();
}

// the two teams of the match, the left one first; with more or fewer teams the mode does nothing, as in the game
let pair = [];
export const setTeams = teams => (pair = teams.length === 2 ? teams : []);

// the number of the colour that something is shown in
export function seen(number, teams = pair) {
	if (!chosen.on || teams.length !== 2) return number;
	return [chosen.left, chosen.right][teams.indexOf(number)] ?? ballColour();
}
export const teamOf = (number, teams) => TEAMS[number === SPECTATORS ? number : seen(number, teams)] ?? TEAMS[SPECTATORS];
