import type {MapId} from './world.ts';

export const uniforms = {
  'foundry-blue': {name:'Werkschutz · Stahlblau',detail:'Stahlblaue Arbeitsjacke, Lederhandschuhe und Stiefel.',color:'#456980',headgear:'none'},
  'foundry-rust': {name:'Stoßtrupp · Rostrot',detail:'Rostbraune Arbeitsjacke, Lederhandschuhe und Stiefel.',color:'#a0472e',headgear:'none'},
  'task-olive': {name:'Spezialkräfte · Olive',detail:'Taktischer Helm, Schutzweste, Funkgerät und olivfarbene Einsatzbekleidung.',color:'#58684c',headgear:'helmet'},
  'task-sand': {name:'Spezialkräfte · Sand',detail:'Taktischer Helm, Schutzweste, Funkgerät und sandfarbene Einsatzbekleidung.',color:'#a09272',headgear:'helmet'},
  'de-panzer': {name:'Heer · Panzerbesatzung', detail:'Schwarze Panzerbekleidung, Feldmütze und rosa Waffenfarbe.', color:'#303135', headgear:'cap'},
  'de-greatcoat': {name:'Heer · Texturierter Mantel', detail:'Importiertes Mantelmodell mit Stofffalten, Koppel, Taschen und Handschuhen.', color:'#626858', headgear:'helmet'},
  'de-field': {name:'Heer · Feldmantel', detail:'Gekürzter Wollmantel, Stahlhelm, Schal und Lederkoppel.', color:'#626858', headgear:'helmet'},
  'de-ss': {name:'Waffen-SS · Feldmantel', detail:'Deutsche Uniform mit Kragenspiegeln und Abzeichen am Stahlhelm.', color:'#626858', headgear:'helmet'},
  'us-field': {name:'US Army · M1943', detail:'Olivfarbene Feldjacke, M1-Helm mit Tarnnetz und Gamaschenstiefel.', color:'#79785a', headgear:'helmet'},
  'fr-alpine': {name:'France · Chasseurs alpins', detail:'Dunkle Gebirgsbekleidung, große schwarze Tarte mit Jagdhorn.', color:'#303e50', headgear:'beret'},
  'fr-liberation': {name:'France · Ausrüstung 1944–45', detail:'US-geprägte khakifarbene Bekleidung mit französischer Tarte und Jagdhorn.', color:'#7a775c', headgear:'beret'},
  'kroenen': {name:'Bonus · Karl Ruprecht Kroenen',detail:'Maskierter Charakter aus Hellboy mit eigenem Bewegungsstil. Gleiche Spielwerte und Trefferzonen.',color:'#343536',headgear:'none'},
  'deadpool': {name:'Bonus · Deadpool', detail:'Optionaler Charakter-Skin. Gleiche Spielwerte und Trefferzonen wie die Uniformen.', color:'#8a2424', headgear:'none'},
  'harley': {name:'Bonus · Harley Quinn', detail:'Optionaler Charakter-Skin. Gleiche Spielwerte und Trefferzonen wie die Uniformen.', color:'#b84e70', headgear:'none'},
  'rocket': {name:'Bonus · Rocket', detail:'Optionaler Charakter-Skin, auf Spielergröße skaliert. Gleiche Spielwerte und Trefferzonen.', color:'#807564', headgear:'none'},
  'commander': {name:'Bonus \u00b7 Commander 1946', detail:'Fiktive Spielfigur aus Wolfenstein: The Old Blood. Feste K\u00f6rperpose; gleiche Spielwerte und Trefferzonen.', color:'#343730', headgear:'none'},
  'leatherface': {name:'Bonus · Leatherface', detail:'Kettensäge optional · fünf frei wählbare Waffen. Angriff halten: 2,2 Sekunden Powermodus mit hohem Tempo, danach 7 Sekunden Erholung.', color:'#88734b', headgear:'none'},
  'homer': {name:'Bonus · Homer Simpson', detail:'Optionaler Charakter-Skin. Gleiche Spielwerte und Trefferzonen wie die Uniformen.', color:'#e3c650', headgear:'none'},
} as const;
export type UniformId=keyof typeof uniforms;
export function uniformOptions(team:'de'|'fr',map:MapId):UniformId[]{
  if(map==='foundry')return team==='de'?['foundry-blue','de-field','de-ss']:['foundry-rust','us-field'];
  const historical:UniformId[]=map==='storm'?[team==='de'?'task-olive':'task-sand']:team==='de'?['de-panzer','de-field','de-ss','de-greatcoat']:map==='alpine'?['fr-alpine','fr-liberation']:['us-field'];
  if(map!=='storm')return [...historical,'kroenen'];
  return [...historical,'deadpool','harley','rocket','homer','leatherface','commander','kroenen'];
}
export function defaultUniform(team:'de'|'fr',map:MapId):UniformId{return uniformOptions(team,map)[0];}
export function validUniform(value:unknown,team:'de'|'fr',map:MapId):value is UniformId{
  return typeof value==='string'&&uniformOptions(team,map).includes(value as UniformId);
}
