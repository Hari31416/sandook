import { simulateSeeds } from './sync-simulation.js';
import { it } from 'vitest';

it('random devices show the same records in the end, seeds 1 to 5', () => simulateSeeds(1, 5));
