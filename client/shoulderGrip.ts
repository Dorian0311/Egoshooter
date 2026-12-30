import * as T from 'three';

type Point=readonly [number,number,number];
type Direction=readonly [Point,Point,Point];
export type ShoulderGrip={
 upper:T.Quaternion;
 clavicle:T.Quaternion;
 sleeve:number;
 wrist:Point;
 palm:readonly [Point,Point];
 fingers:readonly [Direction,Direction,Direction,Direction,Direction];
};

// Local joint frames measured on the dressed, raised arm. The jacket
// follows both joints, the raised webbing on the US coat stays on the
// clavicle. Store the inverse reference once for each skeleton.
function inverse(q:T.Vector4Tuple){
 return new T.Quaternion().fromArray(q).normalize().invert();
}
const worker={
 upper:inverse([.07765,-.21165,-.1018,.96892]),clavicle:inverse([.04509,-.21592,-.03319,.9748]),
};
const field={
 upper:inverse([-.03925,-.05927,-.16271,.98411]),clavicle:inverse([.05435,-.1725,-.08085,.98018]),
};

// Wrist offset from the upper arm in metres, followed by the two palm
// axes and the three phalanx directions of each digit, thumb first.
// Fitted to the raised sleeves and straps at several points in the reach.
export const shoulderGrips:Record<'mill'|'us'|'de'|'tunic',ShoulderGrip>={
 mill:{
  ...worker,sleeve:.74,wrist:[-.05202,.06793,.10419],
  palm:[[.405,-.148,-.837],[-.98,.476,.484]],
  fingers:[
   [[.79,.502,-1.02],[.946,-.364,-.819],[.528,-.787,-.37]],
   [[.141,-.897,-.488],[.477,-1.024,-.203],[.457,-.935,-.09]],
   [[.173,-.897,-.642],[-.229,-1.257,-.67],[-.082,-.31,-.062]],
   [[-.157,-.627,-.603],[-.07,-.418,-.694],[-.012,-.961,-.28]],
   [[.043,-.349,-.919],[.152,-.598,-.611],[-.124,-.88,-.104]],
  ],
 },
 tunic:{
  ...field,sleeve:.475,wrist:[-.02165,.07912,.11657],
  palm:[[1.022,.114,-1.228],[-1.15,-.008,.447]],
  fingers:[
   [[.204,.434,-.68],[.573,-.196,-.9],[.596,-.893,-.405]],
   [[.426,-.158,-.895],[.271,-.75,-.614],[.167,-.921,-.289]],
   [[.505,-.481,-.92],[.307,-.7,-.451],[.244,-.944,-.321]],
   [[.08,-.13,-.93],[.125,-.85,-.488],[.19,-.84,-.099]],
   [[.141,-.326,-.925],[.135,-.572,-.554],[.125,-.808,-.16]],
  ],
 },
 de:{
  ...field,sleeve:.655,wrist:[-.059,.06741,.12499],
  palm:[[.505,.104,-1.009],[-1.032,-.082,.522]],
  fingers:[
   [[.625,.315,-.772],[.392,-.259,-.887],[.495,-.829,-.492]],
   [[.387,-.383,-.989],[.27,-.739,-.657],[.166,-.919,-.313]],
   [[.373,-.466,-.915],[.31,-.679,-.596],[.192,-1.029,-.314]],
   [[.231,-.38,-.928],[.202,-.894,-.356],[.157,-.851,-.175]],
   [[.14,-.292,-.926],[.135,-.621,-.569],[.124,-.806,-.162]],
  ],
 },
 us:{
  ...field,sleeve:0,wrist:[-.04218,.0704,.12594],
  palm:[[.498,.097,-1.277],[-1.051,.113,-.207]],
  fingers:[
   [[.719,.461,-.531],[.324,-.062,-.684],[.49,-.729,-.48]],
   [[.704,-.184,-.927],[.472,-.568,-.571],[.142,-.856,-.413]],
   [[.34,-.175,-.458],[.467,-.873,-.502],[.179,-.885,-.137]],
   [[.45,-.263,-.386],[.701,-.905,-.763],[.116,-.757,-.513]],
   [[.492,-.408,-.756],[.411,-.596,-.473],[.355,-.689,-.251]],
  ],
 },
};
