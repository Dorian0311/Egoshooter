import type {MapId} from './world';

export function isTimeTravel(map:MapId){
 return map==='frontline'||map==='cologne'||map==='alpine';
}

export function supportsCloseCombat(map:MapId){
 return map==='foundry'||isTimeTravel(map);
}
