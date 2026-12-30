"""Generate three standalone metre-scale glTF props for the 1944 setting.

Python 3 + NumPy, Pillow, SciPy and the project's Node dependencies.
Pass a 1774 x 887 two-face albedo atlas
on first build. Subsequent builds can reuse the embedded unmodified PNG.
"""
from io import BytesIO
from pathlib import Path
import json
import struct
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial.transform import Rotation

BASE = Path(__file__).resolve().parents[1] / 'public/shooter'
OUT = BASE / 'models/field-1944'
OUT.mkdir(exist_ok=True, parents=True)
human = json.loads((BASE/'characters/humanoid.json').read_text())
motion = json.loads((BASE/'animations/locomotion.json').read_text())
bones = human['bones']
joint = {b['name']: i for i,b in enumerate(bones)}
heads = np.array([b['head'] for b in bones])
pi = np.pi
V = np.asarray
X, Y, Z = np.eye(3)


def unit(x):
    return x / np.maximum(1e-10, np.linalg.norm(x, axis=-1, keepdims=True))


def blend(t):
    x = np.clip(t, 0, 1)
    return x*x*(3-2*x)


def to_jpeg(rgb, quality):
    f = BytesIO()
    Image.fromarray(np.uint8(np.clip(rgb,0,255))).save(f, 'JPEG', quality=quality, subsampling=0)
    return f.getvalue()


# Each tile encodes sRGB base colour, microfacet roughness and metallicity.
# The same weave displacement drives the tangent-space normal and coat wear.
def textiles(kind):
    us = kind == 'us'
    surfaces = {
        'coat': ('767353' if us else '656c5e', 210, 0),
        'pants': ('625c46' if us else '535954', 222, 0),
        'web': ('aba17b' if us else '8b8863', 204, 0),
        'fold': ('545038' if us else '41483c', 222, 0),
        'hide': ('623e29' if us else '312c27', 145, 0),
        'steel': ('525443' if us else '46504c', 144, 130),
        'black': ('242528', 164, 40),
        'brass': ('b49762', 122, 216),
        'iron': ('5c625e', 144, 193),
        'bright': ('bebcb3', 90, 225),
        'pack': ('77734e' if us else '524d37', 210, 0),
        'clasp': ('554d3a' if us else '4d4d40', 138, 155),
        'cord': ('a49972', 219, 0),
        'ivory': ('d7cba7', 181, 0),
        'sole': ('302c27', 197, 0),
        'mark': ('6d715c' if us else '333934', 183, 15),
    }
    rng = np.random.default_rng(1944)
    size=512
    y,x=np.mgrid[0:size,0:size]
    maps = [np.zeros((size*4,size*4,3), np.uint8) for _ in range(3)]
    def noise(k):
        a = rng.standard_normal((k,k))
        return map_coordinates(a, (y*k/size,x*k/size),order=3,mode='grid-wrap')
    for i,(name,(tint,r,m)) in enumerate(surfaces.items()):
        pigment = np.array(list(bytes.fromhex(tint)),float)
        dust=noise(6)*.52+noise(17)*.28+noise(64)*.21
        grain=rng.normal(size=x.shape)
        coarse=noise(121)
        wear=np.clip((dust+coarse*.3+grain*.14-1.11)*1.65,0,1)
        if name in ('coat','pants','web','pack','cord','fold'):
            warp=np.sin(x*1.17+.63*np.sin(y*.092)) * np.sin(y*1.51+x*.028)
            wool=warp+.4*np.sin(y*2.7+.3*x)+.31*coarse+.4*grain
            height=wool*(.44 if name in ('web','cord') else .24)
            tone=1+.088*grain+.054*wool+.105*dust
            metallic=np.zeros_like(dust)
        elif name in ('hide','sole'):
            relief=abs(coarse+.25*grain)
            height=.24*relief+.22*dust
            tone=1+.11*grain+.16*relief+.19*dust
            metallic=np.zeros_like(dust)
        else:
            scratches=Image.new('L',(size,size))
            d=ImageDraw.Draw(scratches)
            for _ in range(142):
                px,py=rng.integers(0,size,2)
                dx,dy=rng.normal(size=2)*[18,9]
                d.line((px,py,px+dx,py+dy),int(rng.integers(60,220)))
            lines=V(scratches)/255
            height=.075*grain-.34*wear-.16*lines
            tone=1+.066*grain+.08*dust+lines*.30
            if name=='steel' and kind=='de':
                tone+=.045*dust+.033*coarse+.23*lines
                wear=np.clip(wear*.73+np.clip(coarse-1.6,0,1)*.32,0,1)
                height+=.015*coarse-.026*wear
            metallic=m-.34*m*wear
        base=tone[:,:,None]*pigment
        base+=wear[:,:,None]*([26,14,6] if m<70 else [37,9,-4])
        if name=='mark':
            tile=Image.fromarray(np.uint8(np.clip(base,0,255)))
            draw=ImageDraw.Draw(tile)
            def label(text,y,h):
                font=ImageFont.truetype('arialbd.ttf' if sys.platform=='win32' else 'DejaVuSans-Bold.ttf',h)
                draw.text((256,y),text,anchor='mm',font=font,fill='#25231c' if us else '#ccc3a7')
            if us:
                label('U.S.',245,148)
            elif kind=='de':
                # Separate helmet transfer and embroidered tabs in the same UV tile.
                dark,silver='#1b1c1c','#c9c7b9'
                draw.rectangle((0,0,511,511),fill=dark)
                draw.polygon([(18,17),(237,17),(237,224),(128,300),(18,224)],fill=silver)
                for x,y,color in [(128,147,dark),(256,412,silver)]:
                    for shift in (-41,41):
                        draw.polygon([(x+shift+a,y+b) for a,b in (
                            (7,-76),(45,-76),(3,-7),(39,-22),(-13,75),(-49,75),
                            (-3,1),(-40,16))],fill=color)
                for x in (318,441):
                    draw.polygon([(x,145),(x+31,176),(x,207),(x-31,176)],fill=silver)
                    draw.line((x-17,176,x+17,176),fill='#706f63',width=5)
                    draw.line((x,159,x,193),fill='#706f63',width=5)
                for y in (320,501):
                    draw.line((72,y,438,y),fill='#5c5a50',width=3)
            else:
                draw.rectangle((7,10,502,502),outline='#a9a588',width=6)
                label('LICHTWERK',86,53)
                label('S 60',239,112)
                label('GERÄT   0437',372,50)
                label('BAUJAHR  1943',438,37)
            base=V(tile)*(1+.065*grain[:,:,None])
        gy,gx=np.gradient(height)
        normal=unit(np.stack([-gx,-gy,np.ones_like(gx)],-1))
        orm=np.stack((np.full_like(grain,255),r+grain*8+dust*16+wear*15,metallic),-1)
        a,b=i//4*size,i%4*size
        for canvas,data in zip(maps,(base,orm,(normal+1)*127.5)):
            canvas[a:a+size,b:b+size]=np.clip(data,0,255)
    return {k:i for i,k in enumerate(surfaces)},[to_jpeg(s,q) for s,q in zip(maps,(87,74,78))]


class Kit:
    def __init__(self,kind):
        self.kind=kind
        self.slots,self.maps=textiles(kind)
        self.meshes={}
        self.bind='root'
        self.base=np.zeros(3)
        self.axes=np.eye(3)
        self.seed=np.random.default_rng(94)
        self.moving='base'
        self.sole={}
        self.fabrics={}

    def add(self,v,idx,mat,uv=None,n=None,ao=1,bind=None):
        v=np.reshape(v,(-1,3))
        idx=np.array(idx,int).reshape(-1,3)
        if n is None:
            a,b,c=v[idx].transpose(1,0,2)
            fn=unit(np.cross(b-a,c-a))
            n=np.zeros_like(v,dtype=float)
            for col in idx.T:
                np.add.at(n,col,fn)
            n=unit(n)
        if uv is None:
            uv=np.zeros((len(v),2))+.5
        uv=V(uv).reshape(-1,2)
        material='kit'
        if mat in ('face','lamp','blouse','breeches','cornea'):
            material=mat
        else:
            if mat=='insignia':
                material='insignia'
                k=self.slots['mark']
                uv=uv/512
            else:
                k=self.slots[mat]
            if mat=='mark':
                uv=uv*.992+.004
                uv[:,0]=1-uv[:,0]
            elif mat!='insignia':
                scale=self.seed.uniform(.62,.95)
                uv=np.clip(uv,0,1)*scale+self.seed.uniform(.01,1-scale-.01,2)
            uv=(uv+[k%4,k//4])/4
        color=np.broadcast_to(ao, (len(v),3)).copy().astype(float)
        v=v@self.axes.T+self.base
        n=unit(n@self.axes.T)
        bind=self.bind if bind is None else bind
        if isinstance(bind,str):
            j,w=np.zeros((len(v),4),int),np.zeros((len(v),4))
            j[:,0]=joint[bind]
            w[:,0]=1
        elif callable(bind):
            j,w=bind(v)
        else:
            j,w=bind
        self.meshes.setdefault((material,self.moving),[]).append((v,n,uv,color,j,w,idx))

    def orient(self,base=(0,0,0),angles=(0,0,0)):
        self.base=V(base)
        self.axes=Rotation.from_euler('xyz',angles).as_matrix()

    def strip(self,rings,mat,bind=None,ao=1,invert=False):
        rows,width,_=rings.shape
        grid=np.arange(rows*width).reshape(rows,width)
        a=grid[:-1]
        b=np.roll(a,-1,1)
        i=np.vstack((np.stack((a,b,a+width),-1).reshape(-1,3),
                     np.stack((a+width,b,b+width),-1).reshape(-1,3)))
        if invert:
            i=i[:,::-1]
        v=rings.reshape(-1,3)
        a,b,c=v[i].transpose(1,0,2)
        fn=unit(np.cross(b-a,c-a))
        n=np.zeros_like(v)
        for col in i.T:
            np.add.at(n,col,fn)
        n=unit(n).reshape(rings.shape)
        u,t=np.meshgrid(np.linspace(0,1,width+1),np.linspace(0,1,rows))
        # Close UV seam without introducing a hard edge.
        i+=i//width
        last=(i%(width+1)==width-1).any(1)&(i%(width+1)==0).any(1)
        i[last]+=np.where(i[last]%(width+1)==0,width,0)
        uv=np.stack((u,t),-1)
        self.add(np.concatenate((rings,rings[:,:1]),1),i,mat,uv,
                 np.concatenate((n,n[:,:1]),1).reshape(-1,3),ao,bind)

    def path(self,points,r,mat,sides=10,bind=None,ref=None,flatten=1):
        p=V(points,float)
        t=unit(np.gradient(p,axis=0))
        if ref is None:
            ref=np.eye(3)[np.argmin(abs(t[0]))]
        u=[]
        for direction in t:
            ref=unit(ref-direction*np.dot(ref,direction))
            u.append(ref)
        u=V(u)
        v=np.cross(t,u)
        a=np.arange(sides)*(2*pi/sides)
        rad=np.broadcast_to(r,len(p))[:,None,None]
        ring=u[:,None]*np.cos(a)[None,:,None]+v[:,None]*np.sin(a)[None,:,None]*flatten
        self.strip(p[:,None]+rad*ring,mat,bind)

    def tube(self,a,b,r,mat,sides=12,bind=None,bevel=.12):
        a,b=V(a),V(b)
        w=min(.38,bevel*r/np.linalg.norm(b-a))
        p=np.linspace(0,1,2) if w==0 else V([0,w,1-w,1])
        rr=V([r*.88,r,r,r*.88]) if w else V([r,r])
        self.path(a+p[:,None]*(b-a),rr,mat,sides,bind)
        d=unit(b-a)
        u=np.eye(3)[np.argmin(abs(d))]
        u=unit(u-np.dot(d,u)*d)
        t=np.arange(sides)*2*pi/sides
        ring=np.outer(np.cos(t),u)+np.outer(np.sin(t),np.cross(d,u))
        for centre,sign in ((a,-1),(b,1)):
            tris=np.array([[0,k,k+1] for k in range(1,sides-1)])
            self.add(centre+rr[0]*ring,tris[:,::sign],mat,
                     np.stack((np.cos(t),np.sin(t)),-1)*.49+.5,np.tile(sign*d,(sides,1)),bind=bind)

    def box(self,centre,size,mat,r=.003,angles=(0,0,0),bind=None):
        h=V(size)*.5
        bevel=min(r,min(h)*.82)
        rot=Rotation.from_euler('xyz',angles).as_matrix()
        pos,normals,uv,faces=[],[],[],[]
        for axis in range(3):
            for side in (-1,1):
                u,v=(axis+1)%3,(axis+2)%3
                if axis==2:
                    u,v=0,1
                offset=len(pos)
                for i in (-1,1):
                    for j in (-1,1):
                        q=np.zeros(3)
                        q[axis]=side*h[axis]
                        q[u]=i*(h[u]-bevel)
                        q[v]=j*(h[v]-bevel)
                        pos.append(q)
                        normals.append(np.eye(3)[axis]*side)
                        uv.append([.5+i*.5,.5-j*.5])
                faces.extend([np.array(f)[::side]+offset for f in [[0,2,1],[1,2,3]]])
        self.add(V(pos)@rot.T+centre,faces,mat,uv,V(normals)@rot.T,bind=bind)
        if bevel:
            # Connect the tangent planes with a smooth chamfer at every edge.
            xyz=np.array(list(np.ndindex(2,2,2)))*2-1
            q,n,tri=[],[],[]
            for k,sign in enumerate(xyz):
                for i in range(3):
                    a=np.eye(3)[i]*sign
                    q.append(sign*(h-bevel)+bevel*a)
                    n.append(unit(.65*a+.35*sign))
                tri.append([3*k,3*k+1,3*k+2][::int(np.prod(sign))])
                for i in range(3):
                    if sign[i]>0:
                        continue
                    a,b=(i+1)%3,(i+2)%3
                    l=3*(k+2**(2-i))
                    tri.extend([f[::int(sign[a]*sign[b])] for f in
                                [[3*k+a,3*k+b,l+a],[l+a,3*k+b,l+b]]])
            self.add(V(q)@rot.T+centre,tri,mat,V(q)[:,:2]/(2*h[:2])+.5,V(n)@rot.T,bind=bind)

def occlude(v,n,idx):
    # Sparse surface samples in two scales of a voxel grid. Read along
    # the outward normals to darken contact under straps, laps and hems.
    step=.008
    base=v.min(0)-.16
    a,b,c=v[idx].transpose(1,0,2)
    area=np.linalg.norm(np.cross(b-a,c-a),axis=1)
    rng=np.random.default_rng(42)
    which=np.repeat(np.arange(len(a)),np.minimum(2500,(area/(step*step)*1.8+rng.random(len(a))).astype(int)))
    u,t=rng.random((2,len(which),1))
    u=np.sqrt(u)
    points=a[which]*(1-u)+b[which]*(u*t)+c[which]*(u*(1-t))
    shape=np.ceil((v.max(0)-base+.16)/step).astype(int)
    grid=np.zeros(shape,np.float32)
    grid[tuple(((points-base)/step).astype(int).T)]=1
    result=np.ones(len(v))
    for scale,strength in ((1.25,1.9),(3.8,2.7)):
        field=gaussian_filter(grid,scale,truncate=2.7)
        coords=(v-base)/step-.5+n*(scale*1.25)
        occ=map_coordinates(field,coords.T,order=1)
        result*=np.clip(1-strength*np.maximum(occ-.14/scale,0),.61,1)
    return result


def frame(axis,up):
    x=unit(axis)
    z=unit(np.cross(x,up))
    return np.column_stack((x,np.cross(z,x),z))


# Rifle origin in spine-local coordinates. The GLB exposes the attachment
# frame but the preview loads the game's existing rifle as a separate object.
SLING=V([.064,-.016,-.307])
SLING_Z=unit(V([-.857,-.439,-.287]))
SLING_X=unit(np.cross(Y,SLING_Z))
SLING_BASIS=np.column_stack((SLING_X,np.cross(SLING_Z,SLING_X),SLING_Z))


def arm_target(shoulder,goal,pole,lengths):
    line=goal-shoulder
    direction=unit(line)
    x,y=lengths
    reach=np.clip(np.linalg.norm(line),abs(x-y)+.003,x+y-.003)
    along=(x*x-y*y+reach*reach)/(2*reach)
    bend=unit(pole-direction*np.dot(pole,direction))
    offset=direction*along+bend*np.sqrt(max(0,x*x-along*along))
    return unit(offset),unit(direction*reach-offset)


def retarget(name,clip,boot):
    """Transport the arms into an unloaded gait. The source clips expect a
    separate weapon solver. Preserve swing phase from the opposite thigh."""
    carry=name=='carry'
    if carry:
        name='idle'
    frames=len(clip['times'])
    local={b:Rotation.from_quat(np.reshape(q,(-1,4))) for b,q in clip['rotations'].items()}
    output={}
    translations=np.array(clip['rootPositions']).reshape(-1,3)
    for i,t in enumerate(clip['times']):
        phase=2*pi*t/clip['duration']
        world={}
        def place(index):
            if index not in world:
                parent=bones[index]['parent']
                key=bones[index]['name']
                rot=local[key][i] if key in local else Rotation.identity()
                if parent<0:
                    world[index]=(rot,translations[i].copy())
                else:
                    pr,pt=place(parent)
                    world[index]=(pr*rot,pt+pr.apply(heads[index]-heads[parent]))
            return world[index]
        def setworld(key,rot):
            index=joint[key]
            parent=bones[index]['parent']
            if parent<0:
                q=rot
                pos=translations[i].copy()
            else:
                pr,pt=place(parent)
                q=pr.inv()*rot
                pos=pt+pr.apply(heads[index]-heads[parent])
            world[index]=(rot,pos)
            output.setdefault(key,[]).append(q.as_quat())

        idle=name=='idle'
        low=name.startswith('crouch')
        fast=name in ('jog','sprint')
        base=local['root'][i]
        inherit=base.as_euler('xyz')
        root=Rotation.from_euler('xyz',[0 if idle else np.clip(inherit[0]*.37,-.25,.13),
                                         inherit[1]*.6,inherit[2]*.53])
        setworld('root',root)
        turn=local['spine01'][i].as_euler('xyz')[1]*.55
        tilt={'walk':-.115,'jog':-.23,'sprint':-.375,'idle':-.119,'air':-.2,
              'crouchIdle':-.42,'crouchWalk':-.49,'land':-.38}[name]
        tilt+=np.sin(phase)*.012
        if idle:
            turn=-.18+.019*np.sin(phase)
            translations[i,0]=.029+.006*np.sin(phase)
            world[joint['root']]=(root,translations[i].copy())
        for key,f in [('spine05',.19),('spine03',.58),('spine01',1)]:
            setworld(key,Rotation.from_euler('xyz',[tilt*f,turn*f,(-.05*f if idle else inherit[2]*.38)]))
        setworld('neck01',Rotation.from_euler('xyz',[tilt*.46,turn*.62,0]))
        gaze=.11+.085*np.sin(phase) if idle else turn*.24
        setworld('head',Rotation.from_euler('xyz',[tilt*.18+(-.042 if idle else .022)+.014*np.cos(phase),gaze,-.023*np.sin(phase)]))
        floor=[]
        for s,side in [(-1,'.L'),(1,'.R')]:
            yaw=.031*np.tanh(8*np.sin(phase+.3))+.004*s
            setworld('eye'+side,Rotation.from_euler('xyz',[.015*np.cos(phase),yaw,0])*place(joint['head'])[0])
            upper='upperleg01'+side
            shin='lowerleg01'+side
            foot='foot'+side
            a=base*local[upper][i]
            b=a*local[shin][i]
            f=b*local[foot][i]
            if idle:
                a=Rotation.from_euler('xyz',[.153-s*.15,0,-s*.08])
                b=Rotation.from_euler('xyz',[-.125-s*.121,0,s*.022])
                f=Rotation.from_euler('y',-s*.155)
            if name=='crouchIdle' and s<0:
                f=Rotation.from_euler('y',.092)
            # Match both soles in double support by adjusting thigh flexion.
            # Preserve the measured yaw, and keep the rear heel up in a crouch.
            if idle or name=='crouchIdle':
                knee=joint[shin]
                ankle=joint[foot]
                hip=joint[upper]
                hp=bones[hip]['parent']
                pr,pt=place(hp)
                thigh=heads[knee]-heads[hip]
                sole=pt+pr.apply(heads[hip]-heads[hp])+b.apply(heads[ankle]-heads[knee])
                bottom=sole[1]+f.apply(boot[side]-heads[ankle])[:,1].min()
                target=(.648 if low else .927)-translations[i,1]
                for _ in range(5):
                    vec=a.apply(thigh)
                    if abs(vec[2])<.008:
                        break
                    angle=np.clip((bottom+vec[1]+target)/vec[2],-.17,.17)
                    a=Rotation.from_rotvec(X*angle)*a
            setworld(upper,a)
            setworld(shin,b)
            setworld(foot,f)
            step=place(joint[foot])[1]
            floor.append((f.apply(boot[side]-heads[joint[foot]])+step)[:,1].min())
            setworld('clavicle'+side,Rotation.from_euler('xyz',[tilt*.63,turn*.7,inherit[2]*.32]))
            links=[u+side for u in ['upperarm01','lowerarm01','wrist']]
            p,q,r=heads[[joint[u] for u in links]]
            flex=a.as_euler('xyz')[0]
            swing=-.187+(s*.045+.016*np.sin(phase)*s if idle else 0)
            if fast:
                swing=-.23-1.08*(flex-.47)
                bend=1.36
            elif low:
                swing=.085-.34*(flex-1.14)
                bend=1.145
            elif name=='walk':
                swing=-.185-.66*(flex-.25)
                bend=.465+.1*np.sin(phase)*s
            else:
                bend=.36 if idle else .79
            if idle:
                swing=(-.18 if s<0 else -.253)+.017*np.sin(phase+s)
                bend=.595 if s<0 else .48
            swing=np.clip(swing,-1.13,.91)
            elbow=unit(V([s*(.418 if low else .241),-np.cos(swing),-np.sin(swing)]))
            across=.182 if fast or low else .022
            wrist=unit(V([-s*across,-np.cos(swing+bend),-np.sin(swing+bend)]))
            palm=heads[joint['finger3-1'+side]]-r
            thumb=heads[joint['finger1-1'+side]]-r
            if carry:
                spine,centre=place(joint['spine01'])
                mount=centre+spine.apply(SLING)
                axes=spine.as_matrix()@SLING_BASIS
                if s<0:
                    hold=mount+axes@V([-.016,.008,.37])
                    hand_dir=unit(axes@V([-.89,.41,-.22]))
                    thumb_dir=axes[:,2]
                else:
                    hold=mount+axes@V([-.021,-.007,-.021])
                    hand_dir=unit(axes@V([.19,-.19,.96]))
                    thumb_dir=unit(axes@V([.21,.93,.12]))
                target=hold-hand_dir*np.linalg.norm(palm)*.845
                elbow,wrist=arm_target(place(joint[links[0]])[1],target,
                    V([s*.93,-.78,.44]),[np.linalg.norm(q-p),np.linalg.norm(r-q)])
            src=np.cross(q-p,r-q)
            dst=np.cross(elbow,wrist)
            rot1=Rotation.from_matrix(frame(elbow,dst)@frame(q-p,src).T)
            rot2=Rotation.from_matrix(frame(wrist,dst)@frame(r-q,src).T)
            setworld(links[0],rot1)
            setworld(links[1],rot2)
            if carry:
                hand=Rotation.from_matrix(frame(hand_dir,thumb_dir)@frame(palm,thumb).T)
            else:
                hand=Rotation.from_matrix(frame(wrist,dst)@frame(palm,np.cross(palm,thumb)).T)
            setworld(links[2],hand)
            # Wrap the thumb around the stock, distributing the bend across
            # its three joints instead of leaving it in the spread rest pose.
            if carry and s>0:
                for segment,aim in enumerate(([.75,.12,.65],[.54,-.27,.79],[.13,-.57,.82]),1):
                    key=f'finger1-{segment}'+side
                    bone=bones[joint[key]]
                    direction=hand.apply(unit(V(bone['tail'])-bone['head']))
                    goal=axes@unit(V(aim))
                    axis=np.cross(direction,goal)
                    angle=np.arctan2(np.linalg.norm(axis),np.dot(direction,goal))
                    setworld(key,Rotation.from_rotvec(unit(axis)*angle)*hand)
        translations[i,1]-=min(floor)
        if name=='air':
            translations[i,1]+=.148+.085*(1-np.cos(phase))
        if fast:
            translations[i,1]+=.065*np.sin(phase+.18)**4
    rotations={}
    for key,qs in output.items():
        data=np.array(qs)
        for i in range(1,len(qs)):
            if np.dot(data[i-1],data[i])<0:
                data[i]*=-1
        rotations[key]=data
    for s,side in [(-1,'.L'),(1,'.R')]:
        for finger in range(2,6):
            for segment in range(1,4):
                key=f'finger{finger}-{segment}'+side
                bone=bones[joint[key]]
                axis=unit(np.cross(V(bone['tail'])-bone['head'],[-s,.15,0]))
                curl=[.37,.56,.27][segment-1]+.045*(finger-2)+(.25 if name in ('jog','sprint') else 0)
                if carry:
                    curl=[.78,.99,.54][segment-1] if s<0 or finger>2 else [.22,.19,.08][segment-1]
                rotations[key]=np.tile(Rotation.from_rotvec(axis*curl).as_quat(),(frames,1))
    return dict(times=clip['times'],rotations=rotations,rootPositions=translations)


def skin_maps():
    # Coordinates are those of the two unmodified portraits. Work in tangent
    # space so pores and shallow creases respond to moving lights and eyelids.
    rng=np.random.default_rng(8143)
    y,x=np.mgrid[:887,:1774].astype(np.float32)
    west=x>887
    dx=x-np.where(west,1339,453)
    dy=y-np.where(west,314,323)
    def oval(cx,cy,rx,ry):
        return np.exp(-((abs(dx)-cx)/rx)**2-((dy-cy)/ry)**2)
    nose=oval(0,123,62,107)
    forehead=oval(0,-153,183,94)
    lips=oval(0,291,94,23)
    cheek=oval(161,134,91,92)
    orbit=oval(131,3,83,44)
    chin=oval(0,393,185,69)
    coarse=gaussian_filter(rng.normal(size=x.shape),9)*23
    pits=gaussian_filter((rng.random(x.shape)<.055).astype(float),.64)
    height=(.18+.07*cheek+.11*nose+.085*chin-.145*lips-.10*orbit)*(
        gaussian_filter(rng.normal(size=x.shape),.75)*.54-1.42*pits)
    # Arc-shaped forehead lines, lower eyelid folds and nasolabial folds.
    for offset in (-187,-156,-133):
        crease=dy-offset+.00041*dx**2+3.3*np.sin(.028*dx)+coarse*1.25
        height-=.15*forehead*np.exp(-(crease/1.82)**2)
    for offset in (34,48):
        line=dy-offset+.0046*(abs(dx)-128)**2+coarse
        height-=.145*oval(133,39,71,22)*np.exp(-(line/1.67)**2)
    line=abs(dx)-65-.36*(dy-173)+.00104*(dy-241)**2+coarse
    height-=.18*oval(92,246,79,71)*np.exp(-(line/2.5)**2)
    gy,gx=np.gradient(height)
    normals=unit(np.stack((-gx,-gy,np.ones_like(x)),axis=2))
    roughness=.654-.155*nose-.10*forehead-.11*lips-.058*orbit+.046*cheek+.075*chin
    roughness+=.021*coarse+.048*gaussian_filter(rng.normal(size=x.shape),1.1)
    orm=np.stack((np.ones_like(x),np.clip(roughness,.39,.84),np.zeros_like(x)),axis=2)
    return to_jpeg((normals+1)*127.5,94),to_jpeg(orm*255,89)


def pack(kit,filename,atlas=None):
    rigged=kit.kind!='lamp'
    out=dict(asset={'version':'2.0','generator':'Field kit 1944',
                    'copyright':'Original equipment. Human base MakeHuman CC0, motion Quaternius / KinemIQ CC0.' if rigged else 'Original searchlight model'},
             scene=0,scenes=[{'nodes':[]}],nodes=[],meshes=[],materials=[],textures=[],images=[],
             accessors=[],bufferViews=[],buffers=[])
    blob=bytearray()

    def view(data):
        while len(blob)%4:
            blob.append(0)
        out['bufferViews'].append(dict(buffer=0,byteOffset=len(blob),byteLength=len(data)))
        blob.extend(data)
        return len(out['bufferViews'])-1

    def accessor(data,typ='VEC3',fmt='<f4',bounds=False):
        a=np.array(data,dtype=fmt)
        prop=dict(bufferView=view(a.tobytes()),type=typ,count=len(a),
                  componentType={'<f4':5126,'<u4':5125,'<u2':5123,'u1':5121}[fmt])
        if bounds:
            prop.update(min=a.reshape(len(a),-1).min(0).tolist(),max=a.reshape(len(a),-1).max(0).tolist())
        # Joint indices use bytes. Vertex colours remain linear floats.
        out['accessors'].append(prop)
        return len(out['accessors'])-1

    def texture(label,img,mime='image/jpeg'):
        out['images'].append(dict(name=label,bufferView=view(img),mimeType=mime))
        i=len(out['textures'])
        out['textures'].append(dict(source=i))
        return {'index':i}

    albedo,orm,normal=[texture(k,img) for k,img in zip(('Albedo','MetalRough','Normal'),kit.maps)]
    out['materials'].append(dict(name='Field finish',pbrMetallicRoughness={
        'baseColorTexture':albedo,'metallicRoughnessTexture':orm},normalTexture={**normal,'scale':.68}))
    if rigged:
        pores,roughness=skin_maps()
        out['materials'].append(dict(name='Skin',pbrMetallicRoughness=dict(
            baseColorTexture=texture('Portraits',atlas,'image/png'),metallicFactor=0,
            metallicRoughnessTexture=texture('Skin roughness',roughness)),
            normalTexture={**texture('Skin relief',pores),'scale':.86}))
    else:
        out['materials'].append(dict(name='Reflector',pbrMetallicRoughness=dict(
            baseColorFactor=[.76,.7,.56,1],metallicFactor=.81,roughnessFactor=.21),
            emissiveFactor=[.18,.144,.093]))
    mat_ids={'face':1,'lamp':1,'kit':0}
    if rigged:
        mat_ids['cornea']=len(out['materials'])
        out['materials'].append(dict(name='Eyes',pbrMetallicRoughness=dict(
            metallicFactor=0,roughnessFactor=.22)))
    if kit.kind=='de':
        mat_ids['insignia']=len(out['materials'])
        out['materials'].append(dict(name='Insignia',pbrMetallicRoughness=dict(
            baseColorTexture=albedo,metallicFactor=.06,roughnessFactor=.79)))
    if kit.fabrics:
        out['asset']['copyright']+=' '+CREDIT
        if kit.kind=='us':
            # Woven cotton grain shared by the sleeves and the trouser legs.
            rng=np.random.default_rng(349)
            yy,xx=np.mgrid[:1536,:1536]
            threads=np.sin(xx*2.7+.23*np.sin(yy*.65))*np.sin(yy*2.39+xx*.1)
            coarse=map_coordinates(rng.normal(size=(92,92)),[yy/17,xx/17],order=1)
            value=226+threads*16+coarse*11+rng.normal(0,14,xx.shape)
            cotton=texture('Sateen',to_jpeg(np.repeat(value[:,:,None],3,axis=2),92))
        for name,(color,relief) in kit.fabrics.items():
            def encoded(file):
                with Image.open(CLOTHING/file) as im:
                    return texture(file,to_jpeg(V(im.convert('RGB')),92))
            mat_ids[name]=len(out['materials'])
            fabric=dict(metallicFactor=0,roughnessFactor=.87 if name=='blouse' else .74)
            fabric['baseColorTexture']=encoded(color) if kit.kind=='de' else cotton
            out['materials'].append(dict(name=name,pbrMetallicRoughness=fabric,
                normalTexture={**encoded(relief),'scale':.93}))
    nodes=out['nodes']
    roots=out['scenes'][0]['nodes']
    if rigged:
        for i,b in enumerate(bones):
            parent=b['parent']
            t=heads[i]-(heads[parent] if parent>=0 else 0)
            nodes.append(dict(name=b['name'],translation=t.tolist()))
        for i,b in enumerate(bones):
            parent=b['parent']
            if parent<0:
                roots.append(i)
            else:
                nodes[parent].setdefault('children',[]).append(i)
        inv=np.tile(np.eye(4),(len(bones),1,1))
        inv[:,3,:3]=-heads
        out['skins']=[dict(joints=list(range(len(bones))),skeleton=joint['root'],
                           inverseBindMatrices=accessor(inv,'MAT4'))]
        out['animations']=[]
        library=motion['clips'].copy()
        nodes[joint['spine01']].setdefault('children',[]).append(len(nodes))
        nodes.append(dict(name='RifleSocket',translation=SLING.tolist(),
                          rotation=Rotation.from_matrix(SLING_BASIS).as_quat().tolist()))
        library['carry']=library['idle']
        for name,source in library.items():
            clip=retarget(name,source,kit.sole)
            times=accessor(clip['times'],'SCALAR',bounds=True)
            anim=dict(name=name,samplers=[],channels=[])
            for bone,values in list(clip['rotations'].items())+[('root',clip['rootPositions'])]:
                rot=values is not clip['rootPositions']
                data=V(values).reshape(len(clip['times']),-1)
                acc=accessor(unit(data) if rot else data,'VEC4' if rot else 'VEC3')
                anim['channels'].append(dict(sampler=len(anim['samplers']),
                                            target=dict(node=joint[bone],path='rotation' if rot else 'translation')))
                anim['samplers'].append(dict(input=times,output=acc))
            out['animations'].append(anim)

    count=0
    for moving in ('base','yoke','drum'):
        parts=[]
        for (mat,rotates),meshes in kit.meshes.items():
            if rotates!=moving:
                continue
            v,n,uv,rgb,j,w=[np.concatenate(col) for col in list(zip(*meshes))[:-1]]
            starts=np.cumsum([0]+[len(m[0]) for m in meshes[:-1]])
            idx=np.concatenate([m[-1]+offset for m,offset in zip(meshes,starts)])
            a,b,c=v[idx].transpose(1,0,2)
            idx=idx[np.linalg.norm(np.cross(b-a,c-a),axis=1)>1.e-10]
            if mat not in ('face','lamp','insignia','cornea'):
                rgb*=occlude(v,n,idx)[:,None]
            if moving=='drum':
                v-=PIVOT
            live,ids=np.unique(idx,return_inverse=True)
            short=len(live)<65536
            n[np.linalg.norm(n,axis=1)<.01]=Y
            attr=dict(POSITION=accessor(v[live],bounds=True),NORMAL=accessor(n[live]),
                      TEXCOORD_0=accessor(uv[live],'VEC2'),COLOR_0=accessor(np.clip(rgb[live],0,1)))
            if rigged:
                j[w==0]=0
                attr.update(JOINTS_0=accessor(j[live],'VEC4','u1'),WEIGHTS_0=accessor(w[live],'VEC4'))
            assert np.isfinite(v).all() and np.isfinite(n).all() and np.isfinite(uv).all()
            assert np.allclose(w.sum(1),1) and w.min()>=0 and j.max()<len(bones)
            parts.append(dict(attributes=attr,indices=accessor(ids.reshape(-1),'SCALAR','<u2' if short else '<u4'),
                              material=mat_ids[mat]))
            count+=len(idx)
        if not parts:
            continue
        name={'base':filename,'yoke':'Swivel yoke','drum':'Tilting drum'}[moving]
        node=dict(name=name,mesh=len(out['meshes']))
        if moving=='drum':
            node.update(translation=PIVOT.tolist(),rotation=Rotation.from_euler('x',.13).as_quat().tolist())
        if rigged:
            node['skin']=0
        out['meshes'].append(dict(name=node['name'],primitives=parts))
        if moving=='drum':
            nodes[yoke]['children']=[len(nodes)]
        else:
            if moving=='yoke':
                yoke=len(nodes)
            roots.append(len(nodes))
        nodes.append(node)
    # Sparse blink shape affects only the skin on the eyelids. Keep it on
    # a separate skinned primitive so the jacket needs no morph buffers.
    if rigged:
        face=out['meshes'][0]['primitives'].pop(0)
        coords=out['accessors'][face['attributes']['POSITION']]
        offset=out['bufferViews'][coords['bufferView']]['byteOffset']
        pts=np.frombuffer(blob,'<f4',count=3*coords['count'],offset=offset).reshape(-1,3).copy()
        x,y,z=pts.T
        lids=blend((.019-np.abs(np.abs(x)-.031))/.007)*blend((.014-np.abs(y-1.666))/.008)*(z<-.135)
        ids=np.nonzero(lids>0)[0].astype('<u2')
        delta=np.stack((x*0,1.665-y,np.full_like(y,-.0033)),1)[ids]*lids[ids,None]
        sparse=dict(count=len(ids),indices=dict(bufferView=view(ids.tobytes()),componentType=5123),
                    values=dict(bufferView=view(delta.astype('<f4').tobytes())))
        face['targets']=[dict(POSITION=len(out['accessors']))]
        out['accessors'].append(dict(componentType=5126,count=len(x),type='VEC3',
                                min=np.minimum(0,delta.min(0)).tolist(),
                                max=np.maximum(0,delta.max(0)).tolist(),sparse=sparse))
        roots.append(len(nodes))
        nodes.append(dict(name='Face',mesh=len(out['meshes']),skin=0))
        out['meshes'].append(dict(name='Face',primitives=[face],weights=[0],extras={'targetNames':['Blink']}))
        for anim in out['animations']:
            duration=library[anim['name']]['duration']
            if duration<1.6:
                continue
            t0=duration*(.47 if kit.kind=='de' else .68)
            times=accessor([0,t0-.08,t0,t0+.04,t0+.146,duration],'SCALAR',bounds=True)
            values=accessor([0,0,1,1,0,0],'SCALAR')
            anim['channels'].append(dict(sampler=len(anim['samplers']),target=dict(node=roots[-1],path='weights')))
            anim['samplers'].append(dict(input=times,output=values))
    while len(blob)%4:
        blob.append(0)
    out['buffers']=[dict(byteLength=len(blob))]
    desc=json.dumps(out,separators=(',',':'),allow_nan=False).encode()
    desc+=b' '*(-len(desc)%4)
    header=struct.pack('<4sIII4s',b'glTF',2,len(desc)+len(blob)+28,len(desc),b'JSON')
    glb=header+desc+struct.pack('<I4s',len(blob),b'BIN\0')+blob
    if rigged:
        # Keep the existing file intact if the offline simplifier fails.
        tool=Path(__file__).with_name('field-distance.mjs')
        glb=subprocess.run(['node',str(tool)],input=glb,stdout=subprocess.PIPE,check=True).stdout
        if glb[:4]!=b'glTF' or struct.unpack_from('<I',glb,8)[0]!=len(glb):
            raise ValueError('Invalid distance geometry')
    (OUT/(filename+'.glb')).write_bytes(glb)
    print(filename, count,'triangles,',len(glb),'bytes',flush=True)


def chains(links,weights):
    j=np.zeros((len(weights),4),int)
    w=np.zeros_like(j,float)
    j[:,:len(links)]=[joint[k] for k in links]
    w[:,:len(links)]=weights
    return j,w


def torso(v):
    y=v[:,1]
    a=blend((y-1.015)/.134)
    b=blend((y-1.19)/.174)
    return chains(['spine05','spine03','spine01'],np.stack([1-a,a-b,b],-1))




def loops(centre,profile,n=48):
    theta=np.arange(n)*2*pi/n
    y,rx,rz,z=V(profile).T[:,:,None]
    return np.stack((rx*np.cos(theta),y+np.zeros_like(theta),z-rz*np.sin(theta)),2)+centre


def face(k):
    us=k.kind=='us'
    v=V(human['positions']).reshape(-1,3)
    idx=V(human['indices']).reshape(-1,3)
    joints=V(human['skinIndex']).reshape(-1,4)
    weights=V(human['skinWeight']).reshape(-1,4)
    weights/=weights.sum(1,keepdims=True)
    mask=(v[:,1]>1.44)&(abs(v[:,0])<.115)
    tri=idx[mask[idx].all(1)]
    ids,tri=np.unique(tri,return_inverse=True)
    pts=v[ids].copy()
    x,y,z=pts.T.copy()
    face=blend((-z-.058)/.06)
    jaw=np.exp(-((y-1.583)/.036)**2)*face
    nose=np.exp(-((y-1.632)/.023)**2-(x/.015)**2)*face
    cheek=np.exp(-((y-1.64)/.024)**2-((abs(x)-.045)/.022)**2)*face
    pts[:,0]*=1+(.085 if us else .017)*jaw+(.21 if us else -.02)*nose+.045*cheek
    pts[:,2]-=.003*cheek+.005*jaw+(-.001 if us else .002)*nose
    pts[:,1]-=.003*jaw
    collar=1-blend((y-1.519)/.037)
    pts[:,0]=np.clip(pts[:,0],-.062,.062)*collar+pts[:,0]*(1-collar)
    pts[:,2]*=1-.22*collar
    pts[:,1]-=.015*collar
    # Colour projection uses the unposed coordinates. Sides and throat
    # continue into the same scan's clean edge below the cheekbone.
    mid,span,eye,nostril,lip=(1339,270,314,475,607) if us else (453,254,323,493,610)
    u=mid-x*span/.062
    row=np.interp(y,[1.54,1.554,1.598,1.623,1.667,1.685,1.734,1.785],
                     [813,781,lip,nostril,eye,265 if not us else 248,68,34])
    side=1-face*blend((y-1.533)/.022)
    # The sides flow down the throat as one continuous patch. The transition
    # to the front of the chin is tucked into the shadow under the mandible.
    side=np.maximum(side,1-blend((-z-.094)/.026)*blend((y-1.534)/.029))
    u=(1-side)*u+side*(mid-165+732*x+244*(z+.065))
    side_row=438+z*345-(y-1.545)*712
    row=(1-side)*row+side*side_row
    ao_neck=1-.29*side*blend((1.598-y)/.059)*blend((-z-.026)/.052)
    # Do not project the photographed sclera onto the upper and lower lids.
    eye_mask=blend((.022-abs(abs(x)-.031))/.006)*blend((.014-abs(y-1.667))/.007)
    row+=np.where(y>1.667,-1,1)*eye_mask*16
    uv=np.stack((u/1774,row/887),-1)
    ao=(1-.34*blend((1.57-y)/.051))*(1-.19*blend((y-1.667)/.05))
    ao*=1-.12*eye_mask-.17*side
    ao*=1-.88*blend((y-1.583)/.04)*blend((z+.088)/.06)
    ao*=ao_neck*(1-.24*blend((1.495-y)/.043))
    # Slightly warmer cheekbones, ear rims and nostrils against a cooler beard.
    flush=.085*cheek+.095*nose+.132*blend((abs(x)-.067)/.014)*blend((y-1.576)/.051)
    beard=.085*jaw*blend((1.611-y)/.019)
    tint=np.stack((1-.66*beard,1-.77*flush-.34*beard,1-.89*flush),axis=1)
    k.add(pts,tri,'face',uv,ao=ao[:,None]*tint,bind=(joints[ids],weights[ids]))
    # Fully weighted fingers inside thin leather gloves.
    for sign,side_name in ((-1,'.L'),(1,'.R')):
        p,q=[heads[joint[b+side_name]] for b in ['lowerarm01','wrist']]
        glove=(v[:,0]*sign>.424)&((v-q)@unit(q-p)>-.052)
        sel=idx[glove[idx].all(1)]
        ids,sub=np.unique(sel,return_inverse=True)
        hand=v[ids].copy()
        uv=V(human['uv']).reshape(-1,2)[ids]
        uv=(uv-uv.min(0))/np.ptp(uv,axis=0)
        k.add(hand,sub,'hide',uv,bind=(joints[ids],weights[ids]))
        k.tube(q-.029*unit(q-p),q+.029*unit(q-p),.041,'hide',20,'wrist'+side_name)

    for side in ['.L','.R']:
        eye=heads[joint['eye'+side]]+V([0,-.00272,0])
        radius=V([.00003,.00245,.00276,.0047,.0053,.00565,.006,.008,.0115,.0147])
        r=radius[:,None]
        a=np.arange(32)*2*pi/32
        x=(r+np.maximum(0,r-.006)*.5)*np.cos(a)
        y=r*np.sin(a)
        z=-.01472*np.sqrt(1-(r/.015)**2)+x*0
        eye_pos=np.stack((x,y,z),-1)+eye
        # A wet surface catches the environment separately from the face.
        iris=V([.103,.045,.017] if us else [.052,.083,.086])
        colors=V([[.003,.002,.001]]*2+[iris*.54,iris,iris*.67]+[[.015,.013,.012],
                 [.23,.194,.168],[.277,.245,.224],[.202,.147,.132],[.092,.044,.036]])
        shade=(1-.73*blend((y+.001)/.005))*(1-.78*blend((r-.005)/.009))
        shade[2:5]*=(1+.19*np.sin(13*a)+.17*np.cos(8*a+.7))[None,:]
        tint=colors[:,None,:]*shade[:,:,None]
        tint[2,12]=[.83,.81,.76]
        tint[2,13]=[.26,.24,.21]
        k.strip(eye_pos,'cornea','eye'+side,np.concatenate((tint,tint[:,:1]),1).reshape(-1,3))


def insignia_grid(k,v,uv,bind,reverse=False):
    rows,cols=v.shape[:2]
    base=np.arange(rows*cols).reshape(rows,cols)[:-1,:-1].ravel()
    tri=(base[:,None]+[0,1,cols,1,cols+1,cols]).reshape(-1,3)
    k.add(v,tri[:,::-1] if reverse else tri,'insignia',uv,bind=bind)


def helmet_transfer(k,h):
    # Interpolate the actual stamping on the wearer's right, below the vent.
    u,v=np.meshgrid(np.linspace(0,1,11),np.linspace(0,1,13))
    theta=-.115+(.5-u)*.298
    slot=(theta*64/(2*pi))%64
    i=slot.astype(int)
    a=(slot-i)[None,:,:,None]
    profile=h[:,i]*(1-a)+h[:,(i+1)%64]*a
    y=1.727-.044*v+.010*abs(2*u-1)*blend((v-.67)/.33)
    points=[]
    for col in (0,2):
        points.append(V([np.interp(y[r,c],profile[1:,r,c,1],profile[1:,r,c,col])
                         for r,c in np.ndindex(y.shape)]).reshape(y.shape))
    surface=np.stack((points[0]+.00095,y,points[1]),-1)
    insignia_grid(k,surface,np.stack((250-245*u,5+308*v),-1),'head')


def collar_tabs(k,p,idx):
    # Project the tabs onto the stiffened, torso-bound part of each lapel.
    t=p[idx]
    face=(t[:,:,1].max(1)>1.456)&(t[:,:,2].min(1)<-.075)&(abs(t[:,:,0]).min(1)<.135)
    triangles=idx[face]
    a,b,c=p[triangles].transpose(1,0,2)
    b,c=b-a,c-a
    denom=np.cross(b,c)[:,2]
    denom[abs(denom)<1e-10]=np.inf
    u,v=np.meshgrid(np.linspace(0,1,13),np.linspace(0,1,7))
    for side in (1,-1):
        right=side>0
        inner=.069 if right else .082
        xs=side*(inner+.044*(1-u if right else u))
        ys=(1.495 if right else 1.498)-.021*v-.12*(abs(xs)-inner)
        pos=[]
        for x,y in zip(xs.ravel(),ys.ravel()):
            dx,dy=x-a[:,0],y-a[:,1]
            s=(dx*c[:,1]-dy*c[:,0])/denom
            r=(dy*b[:,0]-dx*b[:,1])/denom
            z=a[:,2]+s*b[:,2]+r*c[:,2]
            z[(s<0)|(r<0)|(s+r>1)|~np.isfinite(denom)]=np.inf
            f=z.argmin()
            assert np.isfinite(z[f])
            pos.append([x,y-.0016,z[f]-.0021])
        uv=np.stack((65+382*u,316+190*v) if right else (267+235*u,100+152*v),-1)
        insignia_grid(k,V(pos).reshape(*u.shape,3),uv,'spine01',True)


def helmet(k):
    us=k.kind=='us'
    k.bind='head'
    # Rolled brim, nape skirt and individually shaped peak.
    centre=V([0,0,-.054])
    profile=[(1.69,.105,.139,0),(1.694,.105,.139,0),
             (1.701,.101,.132,0),(1.731,.098,.126,0),(1.76,.093,.119,0),
             (1.783,.082,.106,0),(1.802,.064,.083,0),(1.817,.038,.053,0),
             (1.822,.014,.021,0),(1.823,.0001,.0001,0)]
    h=loops(centre,profile,64)
    a=np.linspace(0,2*pi,64,endpoint=False)
    peak=blend((np.sin(a)-.36)/.49)
    if us:
        h[:3,:,2]-=.017*peak*np.array([1,.96,.35])[:,None]
        h[:4,:,1]-=.019*(1-peak)*np.array([1,.95,.6,.26])[:,None]
        h[:,:,0]*=1.04
    else:
        h[:3,:,1]-=.043*(1-peak)*np.array([1,1,.43])[:,None]
        h[:3,:,0]*=np.array([1.13,1.13,1.025])[:,None]
        h[:2,:,2]+=.018*(1-peak)-.013*peak
        h[3:,:,1]-=.008
    h[:,:,1]+=.008*peak*blend((1.768-h[:,:,1])/.063)
    # The rim is rolled steel, with wear on the exposed leading edge.
    h[:,:,0]*=1.017
    h[:,:,1]-=.004
    k.strip(h,'steel')
    if not us:
        helmet_transfer(k,h)
    k.strip(h*V([.983,1,.983])+[0,-.002,0],'fold',invert=True)
    k.path(np.vstack([h[0],h[0,0]]),.0023,'iron',7)
    if us:
        # Khaki woven net following the profile, bound under the rim.
        for ring in [1,2,3,4,5,6,7]:
            p=h[ring]+(h[ring]-[0,1.678,-.054])*.009
            k.path(np.vstack((p,p[0])),.00094,'pack',5)
        for t in range(0,64,2):
            line=h[np.arange(9),(t+np.arange(9)//2)%64]
            k.path(line+.01*(line-[0,1.678,-.054]),.00095,'pack',5)
    for s in [-1,1]:
        k.tube((s*.094,1.737,-.051),(s*.102,1.737,-.051),.006,'iron',12)
        k.tube((s*.1,1.737,-.051),(s*.103,1.737,-.051),.003,'black',10)
        p=V([[s*.091,1.687,-.088],[s*.077,1.649,-.094],[s*.066,1.608,-.107],
             [s*.056,1.576,-.116],[s*.043,1.56,-.119],[s*.024,1.548,-.127],[0,1.546,-.13]])
        k.path(p,.0088,'web' if us else 'hide',8,ref=Z,flatten=.21)
        k.box((s*.066,1.607,-.108),(.006,.009,.023),'brass' if us else 'iron',.001,(.32,0,-s*.3))




CLOTHING=BASE/'characters/greatcoat'
CREDIT=('German great coat uniform by That one larry (Professor_E12). '
        'https://sketchfab.com/3d-models/german-great-coat-uniform-aa65c341205d42b9be777d3c33614b97 '
        'CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ . '
        'Shortened, reweighted for MakeHuman and refitted with a field belt, equipment and an adjusted collar.')


def scarf(k):
    # A tucked muffler closes the gap between the turned collar and throat.
    # Ring offsets introduce different heights around the two layers.
    rings=loops([0,0,0],[(1.434,.086,.091,-.042),(1.457,.093,.092,-.041),
                          (1.48,.089,.092,-.037),(1.491,.093,.098,-.034),
                          (1.498,.086,.086,-.035),(1.516,.085,.091,-.032),
                          (1.522,.078,.081,-.029),(1.538,.079,.084,-.026),
                          (1.546,.074,.08,-.027),(1.544,.063,.071,-.027),
                          (1.512,.051,.056,-.027)],56)
    a=np.arange(56)*pi/28
    rings[:,:,1]+=.011*np.cos(a*2.0)+.004*np.cos(a*5-.26)
    rings[:,:,1]+=.012*np.sin(np.arange(len(rings))[:,None]*.61+a*1.0)*np.sin(a)
    rings[:,:,1]-=.008
    k.strip(rings,'pants',torso)
    for row in (3,5,8):
        k.path(np.vstack((rings[row],rings[row,0])),.0021,'fold',6,torso)


def field_cut(k):
    # Tailor a continuous cloth shell. Only change the rest pose, leaving
    # identical vertices on either side of the UV seams in the same position.
    parts=json.loads((CLOTHING/'foundry.json').read_text())
    for part in parts:
        name='blouse' if part['name']=='BODY' else 'breeches'
        p=V(part['positions']).reshape(-1,3)
        idx=V(part['indices']).reshape(-1,3)
        uv=V(part['uv']).reshape(-1,2).copy()
        uv[:,1]=1-uv[:,1]
        j=V(part['skinIndex']).reshape(-1,4)
        w=V(part['skinWeight']).reshape(-1,4)
        w/=w.sum(1,keepdims=True)
        x,y,z=p.T.copy()
        ax=abs(x)
        if name=='blouse':
            mantle=(1-blend((ax-.181)/.07))*blend((y-1.08)/.2)
            p[:,2]-=mantle*blend((-z+.024)/.083)*(.02+.013*blend((y-1.2)/.13))
            p[:,1]-=.059*blend((y-1.462)/.149)
            p[:,1]+=.025*blend((y-1.308)/.159)*blend((ax-.06)/.092)*(1-blend((ax-.224)/.112))
            # Pull the top of each sleeve towards the scapula and ease it
            # into the shoulder as the hand descends from the A pose.
            arm=blend((ax-.18)/.125)
            p[:,0]-=.032*np.sign(x)*arm*(1-blend((ax-.293)/.133))
            p[:,1]-=.024*arm*(1-blend((ax-.308)/.093))
            # The lower coat follows each thigh without pulling the belt
            # around. A soft overlap down the midline lets the fronts split.
            hem=(y<1.035)&(ax<.217)
            hem_fall=blend((1.011-y[hem])/.185)
            sway=blend((x[hem]+.050)/.100)
            p[hem,0]*=1+.046*hem_fall
            p[hem,1]-=.051*hem_fall
            p[hem,2]-=.034*hem_fall*blend(-z[hem]/.075)
            j[hem]=[joint['spine05'],joint['upperleg01.L'],joint['upperleg01.R'],0]
            # Keep part of the hem suspended from the waist. With a raised knee,
            # rigid thigh weights would lift the front edge above the cartridge belt.
            follow=hem_fall*(.58+.18*blend((-z[hem]+.04)/.18))
            w[hem]=np.stack((1-follow,follow*(1-sway),follow*sway,sway*0),1)
            shade=.78+.22*blend((y-.807)/.34)
            rgb=V([.82,.99,.96])[None,:]*shade[:,None]
        else:
            p[:,2]-=.034*blend((z-.024)/.077)*blend((.36-y)/.207)
            p[:,2]*=1-.12*blend((y-.673)/.127)
            p[:,0]*=1-.043*blend((y-.67)/.135)
            rgb=V([.84,.91,.89])[None,:]*(.86+.14*blend(y/.45))[:,None]
            for s,side in [(-1,'.L'),(1,'.R')]:
                foot=(y<.143)&(s*x>0)
                j[foot]=[joint['foot'+side],0,0,0]
                w[foot]=[1,0,0,0]
                k.sole[side]=p[foot&(y<.05)]
        if k.kind=='us':
            # Reuse only the sleeve and trouser cuts. Retain the American
            # tunic, cartridge belt and double-buckle boots. Their cloth
            # uses the source weave normal map with new olive vertex colour.
            if name=='blouse':
                keep=(ax>.14)&(y>1.003)
                bury=1-blend((ax-.151)/.062)
                p[:,2]=p[:,2]*(1-.6*bury)+.005*bury
                p[:,1]-=.057*bury
                p[:,0]*=1-.18*bury
                tint=V([.208,.197,.12])
            else:
                keep=y>.162
                gather=1-blend((y-.176)/.079)
                center=np.sign(x)*(.19-.095*(y-.18))
                cuff=np.exp(-((y-.284)/.042)**2)
                p[:,0]=center+(p[:,0]-center)*(1-.32*gather+.095*cuff)
                p[:,2]=-.02+(p[:,2]+.02)*(1-.21*gather+.045*cuff)
                tint=V([.167,.151,.093])
            idx=idx[keep[idx].all(1)]
            with Image.open(CLOTHING/part['albedo']) as im:
                source=V(im)
                tx,ty=np.int32(uv*np.array(im.size)).T
                shade=np.clip(source[ty,tx,:3].mean(axis=-1)/85,.42,1.35)
            rgb=tint[None,:]*shade[:,None]
        # Recompute angle-weighted normals across coincident texture seams.
        _,lookup=np.unique(p.round(5),axis=0,return_inverse=True)
        lookup=lookup.ravel()
        a,b,c=p[idx].transpose(1,0,2)
        normals=np.zeros((lookup.max()+1,3))
        f=unit(np.cross(b-a,c-a))
        for u,v,ids in [(b-a,c-a,idx[:,0]),(c-b,a-b,idx[:,1]),(a-c,b-c,idx[:,2])]:
            angle=np.arccos(np.clip((unit(u)*unit(v)).sum(1),-1,1))
            np.add.at(normals,lookup[ids],f*angle[:,None])
        if name=='blouse' and k.kind=='de':
            # Sleeves can rotate freely without stretching the stiff collar.
            # Blend back into the original four weights at the shoulder seam.
            strength=blend((p[:,1]-1.362)/.064)*blend((.211-abs(p[:,0]))/.059)
            strength*=blend((.01-p[:,2])/.073)
            inside=strength>0
            j1,w1=j[inside],w[inside]
            rows=np.arange(len(j1))
            same=j1==joint['spine01']
            slot=np.where(same.any(1),same.argmax(1),w1.argmin(1))
            w1*=1-strength[inside,None]
            j1[rows,slot]=joint['spine01']
            w1[rows,slot]+=strength[inside]
            j[inside],w[inside]=j1,w1/w1.sum(1,keepdims=True)
        k.add(p,idx,name,uv,unit(normals[lookup]),ao=np.clip(rgb,0,1),bind=(j,w))
        k.fabrics[name]=(part['albedo'],part['normalMap'])
        if name=='blouse' and k.kind=='de':
            collar_tabs(k,p,idx)


def garment(k):
    field_cut(k)
    if k.kind=='de':
        scarf(k)
        return
    us=k.kind=='us'
    # Ring lofts are cut along the local limb axis. Fold amplitude rises at
    # joints and drops to zero at bound cuffs and underneath the belt.
    jacket=[(.811,.176,.158,-.009),(.82,.19,.16,-.009),(.87,.187,.153,-.009),
            (.95,.174,.139,-.01),(1.021,.151,.117,-.011),(1.052,.151,.117,-.012),
            (1.087,.165,.124,-.012),(1.15,.168,.126,-.015),(1.237,.186,.133,-.02),
            (1.31,.209,.14,-.024),(1.36,.222,.134,-.026),(1.423,.219,.12,-.019),
            (1.469,.193,.103,-.012),(1.497,.128,.09,-.01),(1.517,.077,.075,-.01),
            (1.517,.038,.041,-.01)]
    y=np.linspace(.811,1.517,70)
    samples=np.stack([np.interp(y,V(jacket)[:,0],col) for col in V(jacket).T],1)
    h=loops([0,0,0],samples,64)
    a=np.arange(64)*pi/32
    t=y[:,None]
    ripple=.0043*np.sin(a*12+np.sin(t*21)+1.4*np.sin(a*3.1))+.003*np.sin(a*19+8*t)
    ripple+=.005*np.sin(t*90+6*np.sin(a*3))*np.exp(-((t-1.11)/.064)**2)
    ripple+=.003*np.cos(t*82+a*4)*np.cos(8*a+t*32)
    ripple*=blend(np.abs(1.035-t)/.048)
    h[:,:,0]+=ripple*np.cos(a)
    h[:,:,2]-=ripple*np.sin(a)
    def jacket_bind(points):
        # Let the lower jacket travel with each leg before projecting contacts.
        # Waist and equipment keep their existing torso weights.
        j,w=torso(points)
        hem=points[:,1]<.986
        fall=.9*blend((.986-points[hem,1])/.176)
        right=blend((points[hem,0]+.046)/.092)
        j[hem]=[joint['spine05'],joint['upperleg01.L'],joint['upperleg01.R'],0]
        w[hem]=np.stack((1-fall,fall*(1-right),fall*right,fall*0),axis=1)
        return j,w
    k.strip(h,'coat',jacket_bind)
    collar=loops([0,0,0],[(1.452,.124,.114,-.012),(1.49,.112,.104,-.011),
                           (1.505,.094,.095,-.011),(1.529,.089,.092,-.011),
                           (1.535,.084,.085,-.011),(1.531,.069,.076,-.011),
                           (1.502,.053,.064,-.011)])
    collar[:,:,1]-=.025*blend((-collar[:,:,2]-.05)/.05)
    k.strip(collar,'fold',torso)
    k.strip(loops([0,0,0],[(1.435,.128,.133,-.008),(1.462,.116,.122,-.007),
            (1.486,.103,.106,-.009),(1.502,.088,.09,-.011)]),'fold',torso)
    k.path(np.vstack((collar[4],collar[4,0])),.0023,'coat',7,torso)
    k.tube((0,1.465,-.126),(0,1.465,-.136),.0085,'clasp',14,torso)
    for s,side in [(-1,'.L'),(1,'.R')]:
        # Extend the fabric into the boot top throughout ankle flexion.
        gaiter=loops([s*.182,0,-.015],[(.186,.044,.052,0),(.227,.055,.066,0),
                     (.252,.065,.078,0),(.264,.072,.076,0),(.278,.069,.075,0),
                     (.30,.067,.067,0),(.326,.055,.056,0)],28)
        a=np.arange(28)*pi/14
        gaiter[:,:,1]+=.008*np.sin(3*a)+.002*np.cos(5*a)
        k.strip(gaiter,'pants','lowerleg01'+side)
        # The shoulder boards follow the clavicles when the arms swing.
        k.box((s*.151,1.481,-.021),(.113,.012,.05),'fold',.004,(0,0,-s*.247),'clavicle'+side)
        k.tube((s*.102,1.494,-.021),(s*.102,1.503,-.021),.009,'clasp',12,'clavicle'+side)
        k.bind='foot'+side
        # The boot toe is elongated along local -Z. Sole, heel, welt, top
        # cap and lace rows remain attached through the entire gait cycle.
        boot=loops([s*.2,0,0],[(.014,.06,.153,-.086),(.032,.063,.156,-.086),
             (.059,.062,.157,-.085),(.074,.059,.148,-.08),(.081,.055,.129,-.062),
             (.094,.052,.11,-.041),(.121,.057,.084,-.026),(.157,.056,.076,-.023),
             (.174,.057,.078,-.023),(.176,.046,.061,-.023)],32)
        boot[:,:,0]+=-s*.065*(boot[:,:,2]+.025)
        k.strip(boot,'hide')
        sole=boot[:2].copy()
        sole[:,:,0]=s*.2+(sole[:,:,0]-s*.2)*1.055
        sole[:,:,2]=-.086+(sole[:,:,2]+.086)*1.033
        sole[0,:,1]=.003
        k.strip(sole,'sole')
        k.sole[side]=sole[0]-Y*.003
        k.add(sole[0],[[0,i+1,i] for i in range(1,31)],'sole')
        for z in np.arange(-.212,.055,.026):
            width=.106*np.sqrt(1-((z+.086)/.16)**2)
            k.box((s*.2-s*.063*(z+.025),.005,z),(width,.01,.017),'sole',.001)
        for t in range(5):
            z=-.158+.014*t
            y=.082+.011*t
            for sign in (-1,1):
                k.tube((s*.2+sign*.025,y,z),(s*.2-sign*.025,y+.012,z+.013),.0025,'cord' if us else 'black',6)
        k.bind='lowerleg01'+side
        wraps=[(.111,.062,.082,-.024),(.128,.065,.084,-.024),(.173,.061,.078,-.021),
               (.218,.063,.077,-.02),(.246,.066,.079,-.021),(.254,.071,.081,-.021),
               (.26,.059,.062,-.021)]
        cuff=loops((s*.19,0,0),wraps,28)
        cuff[:,:,0]-=s*.098*(cuff[:,:,1]-.17)
        k.strip(cuff,'hide' if us else 'web')
        for hh in [.165,.228]:
            centre=V([s*(.19-.1*(hh-.17)),hh,-.021])
            k.strip(loops(centre,[(-.008,.065,.08,0),(-.007,.069,.083,0),(.007,.069,.083,0),(.008,.066,.08,0)],28),'hide')
            k.box(centre+[s*.068,0,0],(.008,.024,.028),'iron',.001)
    k.bind=torso


def cloth_pocket(k,centre,width,height,depth,mat,yaw,clasp):
    rot=Rotation.from_euler('y',yaw).as_matrix()
    xs=np.linspace(-.5,.5,13)
    ys=np.linspace(-.5,.5,13)
    xx,yy=np.meshgrid(xs,ys)
    def patch(x,y,flap=False):
        w=x*(1-.18*blend((abs(y)-.38)/.16))
        sag=.006*(1-4*x*x)
        bulge=depth*.51+.006*(1-4*x*x)-.0024*np.sin(16*x+y*5)*np.sin(6*y)
        if flap:
            bulge+=.008+.004*blend((.37-y)/.235)
        z=-bulge+width*x*x*.21
        return np.stack((width*w,height*y-sag,z),-1)@rot.T+centre
    def panel(x,y,flap):
        pp=patch(x,y,flap)
        a=np.arange(x.size).reshape(x.shape)[:-1,:-1].ravel()
        b=a+x.shape[1]
        tri=np.r_[np.stack((a,b,a+1),1),np.stack((a+1,b,b+1),1)]
        uv=np.stack((x+.5,.5-y),-1)
        k.add(pp,tri,mat,uv)
        rim=np.concatenate([pp[:,0],pp[-1,1:],pp[-2::-1,-1],pp[0,-2::-1]])
        k.path(rim,.0017 if flap else .0012,'fold',5)
        back=rim+rot@V([0,0,.012 if flap else depth*.91])
        k.strip(np.stack((back[:-1],rim[:-1])),mat)
    panel(xx,yy,False)
    panel(xx,yy*.35+.325,True)
    p=patch(0.,.229,True)
    k.tube(p+rot@V([0,0,.002]),p+rot@V([0,0,-.006]),.008,clasp,12)
    k.tube(p+rot@V([0,0,-.005]),p+rot@V([0,0,-.007]),.0047,'fold',10)
    k.path(patch(xs*.93,.192+xs*0,True),.00084,'coat',5)


def lapel(k,sign,us):
    # A curved facing wraps around the neck and folds onto the upper chest.
    rows=11
    u,v=np.meshgrid(np.linspace(0,1,rows),np.linspace(0,1,rows))
    x=sign*((.009+.085*u)*(1-v)+(.048+.076*u)*v)
    y=(1.495+.01*u)*(1-v)+(1.391+.071*u)*v
    z=(-.112+.054*u**2)*(1-v)+(-.166+.056*u**2)*v-.012*np.sin(pi*v)
    z-=.007*np.sin(pi*u)
    p=np.stack((x,y,z),-1)
    a=np.arange(rows*rows).reshape((rows,rows))[:-1,:-1].ravel()
    b=a+rows
    i=np.r_[np.stack((a,a+1,b),1),np.stack((a+1,b+1,b),1)][:,::sign]
    k.add(p,i,'coat',np.stack((u,v),-1))
    path=np.vstack((p[:,0],p[-1,1:],p[-2::-1,-1]))
    k.path(path,.0029,'fold',7)
    k.path(p[0],.0026,'fold',7)
    k.path(np.vstack((p[1:,1],p[-2,2:-1]))-[0,0,.0007],.00081,'pack',5)
    if not us:
        for j in (5,7):
            k.path(p[j,2:9]-[0,0,.0013],.00212,'cord',6)


def pocket(k,centre,width,height,depth,mat,yaw=0,clasp='clasp'):
    if mat=='coat':
        return cloth_pocket(k,centre,width,height,depth,mat,yaw,clasp)
    rotation=Rotation.from_euler('y',yaw).as_matrix()
    def p(x,y,z):
        return V(centre)+rotation@V([x,y,z])
    k.box(centre,(width,height,depth),mat,.009,(0,yaw,0))
    k.box(p(0,height*.31,-depth*.51),(width+.004,height*.38,.015),mat,.004,(-.08,yaw,0))
    k.box(p(0,height*.083,-depth*.55),(width*.22,height*.32,.012),mat,.003,(0,yaw,0))
    k.tube(p(0,height*.03,-depth*.5-.005),p(0,height*.03,-depth*.5-.011),min(.008,width*.111),clasp,12)
    for sx in [-1,1]:
        k.path([p(sx*width*.44,-height*.42,-depth*.49),p(sx*width*.44,height*.12,-depth*.5)],.00125,'fold',5)


def haversack(k,centre,width,height,depth,yaw,side_bag=False):
    """Gather the corners of a canvas bag and stitch its flap to the back."""
    k.orient(centre,(0,yaw,0))
    n=36
    a=np.linspace(0,2*pi,n,endpoint=False)
    t=np.array([-.51,-.49,-.46,-.41,-.36,-.28,-.19,-.12,-.05,.05,.11,.21,.31,.4,.46,.49,.5])
    x=width*.5*np.sign(np.cos(a))*np.abs(np.cos(a))**.45
    z=-depth*.5*np.sign(np.sin(a))*np.abs(np.sin(a))**.47
    ease=1-.153*blend((abs(t)-.38)/.117)
    ease[[0,-1]]=.001
    shape=t[:,None]
    wrinkle=.011*np.sin(a*7+np.sin(t[:,None]*11)*.72)+.025*np.sin(17*shape+a*4.4)
    wrinkle-=.066*np.exp(-((shape-.28)/.16)**2)*np.cos(a*3+1.4)**6
    ring=np.stack((x*(ease[:,None]+wrinkle),height*shape+np.cos(a*2.7)*.004,
                   z*(ease[:,None]+wrinkle*1.53)),2)
    k.strip(ring,'pack')
    # Flap and binding around the lower seam.
    for i in [3,12]:
        k.path(np.vstack((ring[i],ring[i,0])),.0024,'fold',6)
    points=ring[9:16,:19].copy()
    points[:,:,1]-=.021*np.sin(a[:19])**2
    points[:,:,2]-=.008
    points[:,:,0]*=1.023
    f=np.arange(7*19).reshape(7,19)[:-1,:-1].ravel()
    tri=np.r_[np.stack((f,f+1,f+19),1),np.stack((f+1,f+20,f+19),1)]
    k.add(points,tri,'pack',np.stack(np.meshgrid(np.linspace(0,1,19),np.linspace(0,1,7)),2))
    k.path(points[0],.0032,'fold',7)
    for s in (-1,1):
        cx=width*.306*s
        belt=V([[cx,.455*height,.34*depth],[cx,.506*height,.27*depth],
                [cx,.514*height,-.31*depth],[cx,.42*height,-.53*depth],
                [cx,.21*height,-.55*depth],[cx,-.05*height,-.568*depth],
                [cx,-.174*height,-.541*depth],[cx,-.445*height,-.45*depth]])
        k.path(belt,.009 if side_bag else .014,'hide',8,ref=X,flatten=.21)
        buckle=V([cx,-.107*height,-.553*depth-.002])
        k.box(buckle,(.025 if side_bag else .035,.024,.009),'iron',.002)
        k.box(buckle-[0,0,.005],(.015 if side_bag else .028,.016,.005),'hide',.001)
        k.tube(buckle-[0,0,.006],buckle-[0,0,.009],.004,'brass',8)
    k.orient()


def webbing(k):
    us=k.kind=='us'
    k.bind=torso
    if us:
        # Button placket and paired tapered lapels.
        for a,b in [((0,1.04,-.131),(0,1.21,-.153)),((0,1.21,-.153),(0,1.317,-.167)),
                    ((0,1.317,-.167),(0,1.427,-.14))]:
            k.path([a,b],.019,'coat',10,ref=X,flatten=.29)
        for y,z in [(1.116,-.145),(1.192,-.156),(1.27,-.166),(1.342,-.168),(1.412,-.152)]:
            k.tube((0,y,z+.004),(0,y,z-.007),.0097,'fold' if us else 'clasp',16)
    band='web' if us else 'hide'
    for s in (-1,1):
        if us:
            lapel(k,s,us)
            pocket(k,(s*.087,1.285,-.155),.109,.126,.028,'coat',-s*.32)
            pocket(k,(s*.091,.923,-.149),.134,.136,.047,'coat',-s*.39)
        harness=V([[s*.117,1.036,-.129],[s*.13,1.104,-.126],[s*.14,1.237,-.148],
                   [s*.144,1.335,-.15],[s*.14,1.405,-.135],[s*.141,1.48,-.076],
                   [s*.142,1.495,-.03],[s*.141,1.476,.052],[s*.121,1.422,.089],
                   [s*.085,1.34,.126],[s*.07,1.22,.13],[s*.057,1.045,.119]])
        if not us:
            harness[:,0]*=.94
            harness[:,1]-=V([0,0,0,0,0,.011,.015,.016,.018,.01,.004,0])
            harness[:,2]+=V([0,.005,.009,.028,.025,.007,0,0,-.008,-.009,-.007,0])
        k.path(harness,.023 if us else .017,band,10,ref=X,flatten=.25)
        for dx in (-.011,.011):
            k.path(harness+[s*dx,0,-.004],.00135,'pack' if us else 'fold',5)
        k.box((s*.139,1.188,-.142),(.046,.044,.008),'iron',.002,(0,-s*.3,0))
        k.box((s*.139,1.188,-.148),(.032,.031,.006),band,.001,(0,-s*.3,0))
        k.tube((s*.122,1.19,-.154),(s*.156,1.19,-.144),.003,'brass' if us else 'iron',8)
    k.bind='spine05'
    k.strip(loops((0,1.04,-.012),[(-.036,.15,.115,0),(-.034,.162,.13,0),
            (.034,.162,.13,0),(.036,.15,.115,0)]),band)
    k.box((0,1.042,-.148),(.069,.057,.013),'clasp',.004)
    k.box((0,1.042,-.155),(.053,.042,.006),band,.002)
    if not us:
        k.tube((0,1.042,-.159),(0,1.042,-.163),.019,'iron',20)
    else:
        k.tube((0,1.016,-.16),(0,1.068,-.16),.005,'brass',8)
    for s in (-1,1):
        for j in range(5 if us else 3):
            a=.391+j*(.34 if us else .315)
            pocket(k,(s*.184*np.sin(a),1.04,-.013-.156*np.cos(a)),.05,.094,.049,band,-s*a,'brass' if us else 'iron')
        # Field dressing, flask and closure strap at the hips.
        x,z=s*.166,.087
        if s<0 and not us:
            haversack(k,(-.165,.964,.079),.174,.159,.079,2.1,True)
        elif s<0:
            pocket(k,(x,.971,z),.152,.155,.069,'pack',2.24)
        else:
            k.strip(loops((x,0,z),[(.874,.006,.008,0),(.883,.046,.062,0),(.9,.061,.076,0),
                 (1.007,.061,.076,0),(1.031,.045,.054,0),(1.041,.013,.024,0)]),'pack')
            k.tube((x,1.034,z),(x,1.065,z),.023,'iron')
            k.box((x+.061,.958,z),(.009,.135,.021),band,.003)
    k.bind='spine01'
    # Rear pack. Folded shelter roll, canister and web tie downs.
    if not us:
        haversack(k,(0,1.306,.173),.315,.308,.181,pi)
    else:
        k.box((0,1.301,.182),(.314,.334,.169),'pack',.032)
        k.box((0,1.371,.265),(.322,.135,.044),'pack',.017)
        for s in (-1,1):
            k.path([[s*.145,1.17,.251],[s*.152,1.291,.251],[s*.152,1.412,.254],
                    [s*.137,1.452,.235],[s*.137,1.46,.136]],.005,'fold',8)
            pocket(k,(s*.159,1.289,.182),.114,.176,.052,'pack',-s*pi*.5)
            k.box((s*.115,1.459,.192),(.028,.016,.143),band,.003)
        k.path([[-.146,1.314,.287],[0,1.306,.291],[.146,1.314,.287]],.0033,'fold',6)
        k.box((0,1.366,.289),(.099,.098,.004),'mark',.0006,(0,pi,0))
        for s in [-1,1]:
            k.box((s*.104,1.296,.289),(.027,.314,.014),band,.003)
            k.box((s*.104,1.279,.301),(.041,.045,.011),'clasp',.003)
            k.box((s*.104,1.28,.307),(.026,.028,.005),band,.001)
    k.tube((-.193,1.108,.198),(.193,1.108,.198),.073,'web' if us else 'steel',32)
    if not us:
        for angle in np.linspace(0,2*pi,32,endpoint=False):
            y=1.108+.073*np.cos(angle)
            z=.198+.073*np.sin(angle)
            k.path([[-.183,y,z],[.183,y,z]],.004,'steel',6)
    else:
        theta=np.linspace(0,pi*6.4,116)
        r=np.linspace(.011,.072,len(theta))
        for s in [-1,1]:
            k.path(np.stack((np.full_like(r,s*.202),1.108+r*np.sin(theta),.198+r*np.cos(theta)),1),.0032,'pack',5)
    for s in [-1,1]:
        x=s*.127
        k.tube((x-.013,1.108,.198),(x+.013,1.108,.198),.08,band,24)
        k.tube((s*.191,1.108,.198),(s*.2,1.108,.198),.074,'web' if us else 'iron',24)

def soldier(kind,atlas):
    k=Kit(kind)
    face(k)
    garment(k)
    helmet(k)
    webbing(k)
    pack(k,kind+'-infantry',atlas)


def portrait_data():
    if len(sys.argv)>1:
        png=Path(sys.argv[1]).read_bytes()
    else:
        glb=(OUT/'de-infantry.glb').read_bytes()
        stop=20+struct.unpack_from('<I',glb,12)[0]
        g=json.loads(glb[20:stop])
        image=next(i for i in g['images'] if i['name']=='Portraits')
        view=g['bufferViews'][image['bufferView']]
        start=stop+8+view['byteOffset']
        png=glb[start:start+view['byteLength']]
    if struct.unpack_from('>2I',png,16)!=(1774,887):
        raise ValueError('Expected the 1774 x 887 portrait atlas')
    return png



PIVOT=V([0,1.075,0])


def searchlight():
    k=Kit('lamp')
    def drum(p,r,length,mat,axis=Y,n=40):
        axis=V(axis)
        k.tube(V(p)-length*.5*axis,V(p)+length*.5*axis,r,mat,n)

    def ring(p,r,wire,mat,axis=Y,n=48):
        t=np.linspace(0,2*pi,n+1)
        u=Y if axis is X else X
        points=p+np.outer(np.cos(t),u*r)+np.outer(np.sin(t),np.cross(axis,u)*r)
        k.path(points,wire,mat,8,ref=axis)

    # Cast turntable, three levelling feet with spindle handles.
    for y,r,h,mat in [(.149,.247,.043,'steel'),(.192,.212,.059,'steel'),
                      (.226,.208,.016,'iron'),(.251,.198,.04,'black'),
                      (.276,.221,.038,'steel'),(.312,.198,.049,'steel')]:
        drum([0,y,0],r,h,mat,n=56)
    for angle in [pi,pi/3,-pi/3]:
        k.orient(angles=(0,angle,0))
        k.box([0,.146,.35],[.132,.065,.388],'steel',.009,(-.072,0,0))
        k.box([0,.19,.319],[.04,.102,.356],'steel',.009,(.149,0,0))
        drum([0,.016,.515],.085,.032,'steel')
        drum([0,.047,.515],.051,.032,'iron')
        drum([0,.158,.515],.02,.216,'iron',n=16)
        drum([0,.18,.515],.049,.104,'steel',n=24)
        drum([0,.236,.515],.032,.024,'brass',n=6)
        drum([0,.267,.515],.009,.143,'iron',X,12)
        for s in [-1,1]:
            drum([s*.066,.267,.515],.014,.016,'clasp',X,10)
            drum([s*.043,.20,.445],.013,.018,'iron',n=6)
    k.orient()
    for a in np.arange(16)*pi/8:
        drum([.188*np.cos(a),.341,.188*np.sin(a)],.014,.019,'iron',n=6)
    k.moving='yoke'
    k.box([0,.369,0],[.873,.09,.211],'steel',.012)
    k.box([0,.42,0],[.826,.02,.17],'steel',.006)
    for s in (-1,1):
        for z in (-.078,.078):
            k.path([[s*.149,.412,z],[s*.318,.468,z],[s*.404,.673,z],[s*.407,1.054,z*.44]],
                   [.027,.034,.027,.014],'steel',10)
        k.box([s*.408,.732,0],[.054,.718,.122],'steel',.009)
        k.box([s*.443,.761,0],[.026,.581,.04],'iron',.007)
        drum([s*.412,1.075,0],.109,.078,'steel',X)
        drum([s*.457,1.075,0],.072,.03,'iron',X)
        drum([s*.475,1.075,0],.046,.026,'steel',X,8)
        for a in np.arange(8)*pi/4:
            drum([s*.456,1.075+.089*np.sin(a),.089*np.cos(a)],.01,.018,'iron',X,6)
    # Adjustment wheel, switchbox and braided conduit.
    k.box([.445,.75,.097],[.095,.177,.155],'steel',.014)
    drum([.515,.75,.094],.036,.14,'iron',X)
    ring([.573,.75,.094],.146,.012,'black',X)
    for a in np.arange(5)*pi*.4:
        k.tube([.57,.75,.094],[.57,.75+.144*np.cos(a),.094+.144*np.sin(a)],.008,'iron',8)
    drum([.617,.894,.094],.017,.107,'hide',X,16)
    k.box([-.46,.635,0],[.134,.254,.198],'steel',.014)
    k.box([-.533,.635,0],[.017,.221,.178],'iron',.005)
    k.box([-.543,.645,0],[.131,.144,.003],'mark',0,(0,-pi/2,0))
    for z in [-.071,.071]:
        for y in [.544,.726]:
            drum([-.547,y,z],.007,.009,'brass',X,8)
    k.path([[-.468,.546,0],[-.478,.382,0],[-.414,.281,0],[-.341,.222,0],
            [-.218,.195,0]],.016,'black',12)
    for angle in np.linspace(.22,1.7,6):
        x,y=-.29-.19*np.cos(angle),.407-.19*np.sin(angle)
        d=V([np.sin(angle),-np.cos(angle),0])
        drum([x,y,.0],.02,.016,'iron',d,10)

    k.moving='drum'
    k.orient(PIVOT)
    # Rolled metal drum, ventilated housing, reflector, concentric lens
    # grooves and protective bars all share the real trunnion pivot.
    for z,r,h,mat in [(0,.331,.564,'steel'),(-.27,.35,.052,'steel'),
                      (-.305,.347,.021,'iron'),(-.318,.335,.021,'black'),
                      (.269,.345,.043,'iron'),(.305,.324,.049,'steel'),
                      (.333,.272,.032,'steel'),(.36,.178,.064,'black'),
                      (.39,.186,.018,'iron'),(.409,.128,.045,'steel')]:
        drum([0,0,z],r,h,mat,Z,64)
    for z in [-.22,.13,.225]:
        ring([0,0,z],.331,.007,'iron',Z,64)
    drum([0,0,-.331],.313,.009,'lamp',Z,80)
    for r in [.057,.12,.17,.22,.274,.307]:
        ring([0,0,-.338],r,.0038,'bright',Z,64)
    drum([0,0,-.346],.046,.018,'bright',Z,32)
    drum([0,0,-.36],.027,.023,'ivory',Z,32)
    ring([0,0,-.352],.328,.013,'steel',Z,72)
    for dx in np.arange(-3,4)*.085:
        dy=np.sqrt(.328**2-dx**2)
        for a in (0,pi/2):
            k.orient(PIVOT,(0,0,a))
            k.tube([dx,-dy,-.359],[dx,dy,-.359],.0042,'iron',8)
    for i in range(24):
        k.orient(PIVOT,(0,0,i*pi/12))
        drum([0,.343,-.286],.009,.026,'iron',Y,6)
        if i%3==0:
            k.box([0,.35,-.3],[.039,.021,.124],'steel',.004)
            drum([0,.364,-.264],.011,.023,'brass',Y,6)
            drum([0,.353,-.347],.013,.059,'iron',X,10)
        k.box([0,.228,.357],[.023,.073,.016],'black',.005)
        k.box([.009,.228,.366],[.012,.077,.015],'steel',.003,(0,.38,0))
        drum([0,.299,.332],.01,.018,'iron',Z,6)
    k.orient(PIVOT)
    for s in [-1,1]:
        drum([s*.351,0,0],.062,.108,'iron',X)
        drum([s*.328,0,0],.098,.041,'steel',X)
        k.path([[s*.17,.123,.325],[s*.17,.138,.416],[s*.17,.12,.448],
                [s*.17,-.12,.448],[s*.17,-.138,.416],[s*.17,-.123,.325]],.012,'iron')
        drum([s*.17,0,.448],.019,.194,'hide',Y,16)
    k.box([0,.333,.04],[.169,.065,.241],'steel',.013)
    for z in np.linspace(-.072,.144,8):
        k.box([0,.379,z],[.176,.016,.027],'iron',.005,(-.36,0,0))
    k.box([0,-.327,.105],[.272,.107,.253],'steel',.015)
    for j in range(5):
        k.box([0,-.386,.01+.044*j],[.235,.009,.017],'black',.003)
    k.orient()
    pack(k,'searchlight-60')


if __name__=='__main__':
    searchlight()
    atlas=portrait_data()
    for country in ('de','us'):
        soldier(country,atlas)
