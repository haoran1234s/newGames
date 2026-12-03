'use strict';

const { cpSync, readFileSync, writeFileSync } = require('node:fs');
const { resolve, join } = require('node:path');

const source = resolve(__dirname, '..');
const project = resolve(process.argv[2] || join(source, 'build/wechatgame'));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const write = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const configFile = join(project, 'project.config.json');
const config = read(configFile);
const minigame = resolve(project, config.miniprogramRoot || '.');
const gameFile = join(minigame, 'game.json');
const game = read(gameFile);

cpSync(join(source, 'wechat/open-data-context'), join(minigame, 'open-data-context'), { recursive: true });
cpSync(join(source, 'cloudfunctions'), join(project, 'cloudfunctions'), { recursive: true });
game.openDataContext = 'open-data-context';
config.cloudfunctionRoot = 'cloudfunctions/';
if (project === minigame) {
  const packOptions = config.packOptions ||= {};
  const ignore = packOptions.ignore ||= [];
  if (!ignore.some(item => item.type === 'folder' && item.value === 'cloudfunctions')) {
    ignore.push({ type: 'folder', value: 'cloudfunctions' });
  }
}
write(gameFile, game);
write(configFile, config);
console.log(`Prepared WeChat cloud and open data context: ${project}`);
