import * as T from 'three';
import type {ShotgunReload} from './shotgunReload';

type Direction=[number,number,number];
// Tangents along each phalanx, in the space of the fitted weapon. The
// support fingers wrap up the far side, opposite the pad of the thumb.
const support:Direction[][]=[
 [[.13,.97,-.22],[.14,.96,-.24],[.08,.90,-.41]],
 [[.94,.19,-.29],[.40,.91,-.16],[-.1,.99,.02]],
 [[.59,.78,-.20],[-.04,.99,-.11],[-.66,.74,.01]],
 [[.33,.94,-.09],[-.08,1,-.04],[-.61,.79,.01]],
 [[.28,.96,.04],[-.05,1,.04],[-.32,.92,.11]],
];
const grip:Direction[][]=[
 [[-.33,.94,.13],[-.83,.56,.05],[-.99,.06,-.11]],
 [[.10,.15,-.99],[.13,.06,-1],[-.12,-.03,-.98]],
 [[-.56,-.26,-.78],[-.98,.02,.08],[-.73,.63,.24]],
 [[-.70,-.09,-.70],[-.96,.14,.23],[-.68,.62,.39]],
 [[-.77,.08,-.63],[-.92,.17,.34],[-.59,.59,.56]],
];
const pressing:Direction[]=[[-.12,-.56,-.82],[-.78,-.49,-.39],[-.94,.26,.12]];

// The straight stock sits higher in the palm than a vertical grip.
// These tangents follow the measured stock profile and guard, in the
// same local axes as the wrist socket. Only the index changes on firing.
export const millRifleWrist=new T.Vector3(.03835,.00923,.12729);
export const millSupportWrist=new T.Vector3(-.07931,-.04957,-.11781);
export const shotgunSupportWrist=new T.Vector3(-.07314,-.07111,-.10682);
export const shotgunTriggerWrist=new T.Vector3(.04285,.00461,.1331);
// Rest the palm under the guard and wrap the pads around the measured
// fore-end section. The middle knuckle needs space below the wood.
const woodSupport:Direction[][]=[
 [[.039,.9741,-.2227],[.0557,.968,-.2447],[.0303,.9087,-.4162]],
 [[.891,.3684,-.2653],[.3437,.9261,-.1555],[-.1089,.9936,.0288]],
 [[.5557,.8204,-.1347],[.0612,.9923,-.1078],[-.6665,.7455,.006]],
 [[.3457,.9322,-.1074],[.0845,.9958,-.0353],[-.5272,.8497,.0114]],
 [[.3129,.949,.0382],[-.0172,.9991,.0386],[-.311,.9435,.1142]],
];
const doubleSupport:Direction[][]=[
 [[-.0588,.9734,-.2214],[-.1382,.9632,-.2304],[.0359,.9094,-.4144]],
 [[.9209,.2285,-.3157],[.1073,.9816,-.1581],[-.2309,.9727,.0225]],
 [[.6647,.7229,-.1889],[-.1473,.9773,-.152],[-.6044,.7964,.0202]],
 [[.4446,.8912,-.0903],[-.0354,.9986,-.0403],[-.5645,.8254,.0101]],
 [[.6233,.7809,.0408],[.1354,.9901,.0365],[-.317,.9411,.1174]],
];
// Close around the brass at the base, leaving the noses free to enter the bores.
const pairGrip:Direction[][]=[
 [[.01979,.97847,-.18],[-.06919,.92007,-.36],[.47728,.84923,-.26]],
 [[.84112,.52167,-.12],[.45511,.88254,-.13],[-.19915,.96997,.12]],
 [[.49369,.85901,-.13],[.00736,.99722,-.036],[-.62731,.76635,.02]],
 [[.15718,.97226,-.17],[-.20219,.95087,-.22],[-.79945,.5813,-.08]],
 [[.23,.96,-.1],[.02,.98,-.21],[-.42,.82,-.38]],
];
const singleGrip:Direction[][]=[
 [[.26302,.95447,-.17],[.11712,.91432,-.39],[.45763,.85999,-.26]],
 [[.52522,.84068,-.13],[.05781,.98912,-.09],[-.51474,.8524,.07]],
 [[.06416,.98803,-.08],[-.11188,.98208,-.11],[-.67412,.72619,-.1]],
 [[-.25152,.94781,-.16],[-.36919,.90139,-.22],[-.80299,.58952,-.08]],
 [[-.23,.96,-.1],[-.26,.94,-.21],[-.42,.82,-.38]],
];
const stockGrip:Direction[][]=[
 [[-.691,.668,-.277],[-.995,.067,-.074],[-.752,-.659,-.001]],
 [[-.137,.084,-.987],[.073,-.026,-.997],[-.224,-.164,-.961]],
 [[-.71,-.692,-.132],[-.981,.196,-.012],[-.574,.806,.145]],
 [[-.915,-.385,.118],[-.994,.031,.107],[-.513,.832,.211]],
 [[-.932,.286,.223],[-.917,-.041,.396],[-.729,.577,.368]],
];
const stockPress:Direction[]=[[-.03,-.57,-.82],[-.38,-.5,-.78],[-.94,.24,-.26]];
const doublePress:Direction[]=[[-.28873,-.6056,-.74154],[-.54497,-.52589,-.65303],[-.86115,-.44974,-.23698]];
const doubleGrip:Direction[][]=[
 [[-.7013,.6455,-.3025],[-.9964,.0221,-.0818],[-.7436,-.6686,-.0031]],
 [[-.1773,.1013,-.9789],[.0338,-.0111,-.9994],[-.2558,-.1609,-.9532]],
 [[-.7133,-.6903,-.1214],[-.9889,.1473,-.0217],[-.6029,.7846,.1449]],
 [[-.9503,-.2889,.1157],[-.9664,.2066,.1531],[-.4059,.8871,.2197]],
 [[-.8806,.3266,.3433],[-.9156,-.0167,.4017],[-.7288,.5772,.3683]],
];

// A support hand becomes the firing hand after an arm injury. The wrist
// targets are in the prepared world mesh's coordinates, including each
// model's distinct origin. Tangents are mirrored for a left-handed grip.
type PistolPose={wrist:Direction;axis:Direction;span:Direction;digits:Direction[][];trigger:Direction[]};
const luger:PistolPose={
 wrist:[.04261,-.00962,.1209],axis:[-1.559,1.867,-11.735],span:[.16,-7.005,2.466],
 digits:[
  [[-.916,.182,-.356],[-.755,.323,-.56],[.042,.037,-.999]],
  [[-.002,.271,-.963],[-.148,.073,-.986],[-.297,-.076,-.952]],
  [[-.519,.214,-.828],[-.931,.133,.339],[-.243,.17,.955]],
  [[-.74,.29,-.607],[-.932,.18,.314],[-.217,.183,.959]],
  [[-.823,.072,-.563],[-.982,.014,.19],[-.55,.096,.83]],
 ],
 trigger:[[-.11,.25,-.96],[-.83,.07,-.56],[-.96,-.14,.24]],
};
const p38:PistolPose={
 wrist:[.06503,.00042,.00832],axis:[-3.975,3.562,-10.73],span:[.509,-7.29,1.33],
 digits:[
  [[-.969,-.145,.198],[-.829,.555,-.069],[-.319,.062,-.946]],
  [[.405,.39,-.827],[-.534,.185,-.825],[-.216,-.116,-.969]],
  [[-.69,.066,-.72],[-.844,.225,.487],[.173,.328,.934]],
  [[-.957,.24,-.164],[-.879,.164,.447],[-.297,.146,.942]],
  [[-.968,.14,-.207],[-.995,.085,-.045],[-.788,.105,.607]],
 ],
 trigger:[[.14,.18,-.97],[-.76,-.28,-.59],[-.92,-.22,.33]],
};
export const pistolPose=(weapon:number)=>weapon===11?p38:luger;

function frame(axis:T.Vector3,span:T.Vector3){
 const x=axis.clone().normalize(),z=new T.Vector3().crossVectors(x,span).normalize();
 return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x,new T.Vector3().crossVectors(z,x),z));
}

// Two axes are needed here. Aiming the middle knuckle alone leaves the
// palm free to roll whenever the elbow pole or the stance changes.
export function millGrip(wrist:T.Object3D,left:boolean){
 const digits=Array.from({length:5},(_,i)=>[1,2,3].map(j=>
  wrist.getObjectByName('finger'+(i+1)+'-'+j+(left?'.L':'.R'))!));
 if(digits.some(row=>row.some(b=>!b)))return;
 const base=(i:number)=>{
  const p=new T.Vector3();
  for(let b=digits[i][0];b!==wrist;b=b.parent!)p.add(b.position);
  return p;
 };
 const bind=frame(base(1),base(4).sub(base(1)));
 const palm=left?frame(new T.Vector3(6.1,4.9,-9.1),new T.Vector3(-2.6,-2.8,7)):
  frame(new T.Vector3(-1.55,5.25,-10.65),new T.Vector3(-.32,-7,4.5));
 palm.multiply(bind.invert());
 // Resolve in bind space once. Distal joints carry the curvature of the
 // previous segment and retain the mesh's own phalanx lengths and twist.
 function solve(palm:T.Quaternion,directions:Direction[][],trigger?:Direction[]){
  const joints=digits.flatMap((row,i)=>{
   const closed=palm.clone(),active=palm.clone();
   return row.map((bone,j)=>{
    const axis=(j<2?row[j+1]:bone).position.clone().normalize();
    function local(parent:T.Quaternion,direction:Direction){
     const target=new T.Vector3(...direction).normalize().applyQuaternion(parent.clone().invert());
     const q=new T.Quaternion().setFromUnitVectors(axis,target);
     parent.multiply(q);
     return q;
    }
    const rest=local(closed,directions[i][j]);
    const press=trigger&&i===1?local(active,trigger[j]):undefined;
    // The base of the finger leads the pad around the wider receiver.
    const lead=press&&trigger===doublePress?(j===0?.26:j===1?-.24:-.58):0;
    return {bone,rest,press,lead};
   });
  });
  return {palm,joints};
 }
 const standard=solve(palm,left?support:grip,left?undefined:pressing);
 const stock=left?
  solve(frame(new T.Vector3(6.74034,3.90174,-9.13095),new T.Vector3(-3.04748,-2.13657,7.05323)).multiply(bind),woodSupport):
  solve(frame(new T.Vector3(-1.462,.632,-11.878),new T.Vector3(-.615,-6.636,3.281)).multiply(bind),stockGrip,stockPress);
 const double=left?
  solve(frame(new T.Vector3(7.32601,4.40526,-8.42338),new T.Vector3(-3.50305,-2.53899,6.69941)).multiply(bind),doubleSupport):
  solve(frame(new T.Vector3(-.59683,.27569,-11.96627),new T.Vector3(-2.25055,-6.15192,3.50266)).multiply(bind),doubleGrip,doublePress);
 const pistols=new Map<PistolPose,ReturnType<typeof solve>>();
 function fittedPistol(model:PistolPose){
  let fitted=pistols.get(model);
  if(!fitted){
   const mirror=([x,y,z]:Direction):Direction=>[left?-x:x,y,z];
   const axes=frame(new T.Vector3(...mirror(model.axis)),new T.Vector3(...mirror(model.span)));
   fitted=solve(axes.multiply(bind),model.digits.map(row=>row.map(mirror)),model.trigger.map(mirror));
   pistols.set(model,fitted);
  }
  return fitted;
 }
 let openPalm:ReturnType<typeof solve>|undefined;
 function brace(){
  const s=left?-1:1;
  const flat=frame(new T.Vector3(-.32*s,-.449,-1),new T.Vector3(s,0,.03)).multiply(bind);
  return openPalm??=solve(flat,[
   [[-.85*s,-.25,-.52],[-.65*s,-.13,-.78],[-.58*s,-.03,-.83]],
   ...Array.from({length:4},(_,i):Direction[]=>[
    [s*(-.34+.121*i),-.20,-1],[s*(-.29+.117*i),-.091,-1],[s*(-.28+.132*i),-.035,-1]
   ]),
  ]);
 }
 const orientation=new T.Quaternion(),parent=new T.Quaternion(),origin=new T.Vector3(),scale=new T.Vector3();
 const turn=new T.Quaternion();
 let pair:ReturnType<typeof solve>|undefined,one:ReturnType<typeof solve>|undefined;
 return (actor:T.Quaternion,weapon:T.Quaternion,ready:number,reload:number,progress:number,longGun:'rifle'|'shotgun'|undefined,single?:PistolPose|'brace',loading?:ShotgunReload)=>{
  const {palm,joints}=single==='brace'?openPalm??brace():single?fittedPistol(single):
   longGun==='shotgun'?double:longGun==='rifle'?stock:standard;
  // Arm IK has already updated the forearm. Keep the free wrist pose on
  // the way to the belt and close the fingers while carrying a magazine.
  wrist.parent!.matrixWorld.decompose(origin,parent,scale);
  const transfer=left&&!single&&longGun==='shotgun'&&reload>0?loading:undefined;
  orientation.copy(parent).invert().multiply(actor).multiply(weapon);
  if(transfer){
   const q=transfer.handRotation;
   orientation.multiply(turn.set(-q.x,q.y,-q.z,q.w));
  }
  orientation.multiply(palm);
  const release=left&&!single&&!transfer?reload:0;
  wrist.quaternion.slerp(orientation,1-release);
  const draw=T.MathUtils.smoothstep(progress,.22,.33)*(1-T.MathUtils.smoothstep(progress,.66,.79));
  const open=transfer?transfer.contact*.46:release*(.8-.56*draw);
  const feed=transfer?.hold?(transfer.single?one??=solve(double.palm,singleGrip):pair??=solve(double.palm,pairGrip)):undefined;
  const curl=ready*(1-reload);
  for(let i=0;i<joints.length;i++){
   const {bone,rest,press,lead}=joints[i];
   bone.quaternion.copy(rest);
   if(press)bone.quaternion.slerp(press,curl+lead*curl*(1-curl));
   else if(open)bone.quaternion.slerp(neutral,open);
   if(feed)bone.quaternion.slerp(feed.joints[i].rest,transfer!.hold);
  }
 };
}
const neutral=new T.Quaternion();
