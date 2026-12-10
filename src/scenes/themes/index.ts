import { registerScene } from '../registry';
import { AbyssScene } from './abyssScene';
import { DarkScene } from './darkScene';
import { ForestScene } from './forestScene';
import { GreyScene } from './greyScene';
import { SnowScene } from './snowScene';
import { VioletScene } from './violetScene';

registerScene('dark', () => new DarkScene());
registerScene('light', () => new SnowScene());
registerScene('grey', () => new GreyScene());
registerScene('abyss', () => new AbyssScene());
registerScene('forest', () => new ForestScene());
registerScene('violet', () => new VioletScene());
