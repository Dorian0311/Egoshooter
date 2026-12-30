import * as T from 'three';

// Bone transforms are affine, including joint scale. In the automatic
// pose traversal the last row is always (0,0,0,1). Match Three's local
// matrices and propagation order while skipping its four row products.
export class MillBone extends T.Bone{
 override updateMatrixWorld(force?:boolean){
  const p=this.parent?.matrixWorld.elements;
  if(!p||!this.matrixAutoUpdate||!this.matrixWorldAutoUpdate||p[3]||p[7]||p[11]||p[15]!==1){
   super.updateMatrixWorld(force);
   return;
  }
  this.updateMatrix();
  const t=this.matrixWorld.elements,m=this.matrix.elements;
  for(let i=0;i<12;i+=4){
   const x=m[i],y=m[i+1],z=m[i+2];
   t[i]=p[0]*x+p[4]*y+p[8]*z;
   t[i+1]=p[1]*x+p[5]*y+p[9]*z;
   t[i+2]=p[2]*x+p[6]*y+p[10]*z;
  }
  t[3]=t[7]=t[11]=0;t[15]=1;
  t[12]=p[0]*m[12]+p[4]*m[13]+p[8]*m[14]+p[12];
  t[13]=p[1]*m[12]+p[5]*m[13]+p[9]*m[14]+p[13];
  t[14]=p[2]*m[12]+p[6]*m[13]+p[10]*m[14]+p[14];
  this.matrixWorldNeedsUpdate=false;
  for(let i=0;i<this.children.length;i++)this.children[i].updateMatrixWorld(true);
 }
}
