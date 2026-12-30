"""Cut the credited greatcoat to work-jacket length and bind it to the player rig."""
import json
from pathlib import Path
import numpy as np
from scipy.spatial import cKDTree
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

root = Path('public/shooter/characters')
body = json.loads((root / 'humanoid.json').read_text())
vertices = np.array(body['positions']).reshape(-1, 3)
joints = np.array(body['skinIndex']).reshape(-1, 4)
weights = np.array(body['skinWeight']).reshape(-1, 4)
names = np.array([bone['name'] for bone in body['bones']])
primary = names[joints[:, 0]]
pieces = json.loads((root / 'greatcoat/rigged.json').read_text())


def fade(v, start, end):
    t = np.clip((v - start) / (end - start), 0, 1)
    return t * t * (3 - 2 * t)


def refit_normals(source, fitted, normal, indices):
    # Rotate the authored normals by the change in each patch's area normal.
    # Keep hard edges, but give duplicate vertices on UV seams the same turn.
    _, ids = np.unique(source, axis=0, return_inverse=True)
    ids = ids.ravel()
    triangles = indices.ravel().reshape(-1, 3)

    def directions(positions):
        a, b, c = positions[triangles].transpose(1, 0, 2)
        areas = np.cross(b - a, c - a)
        normals = np.zeros_like(positions)
        for corner in triangles.T:
            np.add.at(normals, ids[corner], areas)
        normals /= np.maximum(1e-10, np.linalg.norm(normals, axis=1, keepdims=True))
        return normals[ids]

    original, adjusted = directions(source), directions(fitted)
    turn = np.cross(original, adjusted)
    first = np.cross(turn, normal)
    rotated = normal + first + np.cross(turn, first) / np.maximum(
        1e-6, 1 + np.sum(original * adjusted, axis=1, keepdims=True))
    return rotated / np.maximum(1e-10, np.linalg.norm(rotated, axis=1, keepdims=True))


def sleeve_mask(pos, indices):
    # Below the armholes each sleeve is a separate connected piece. Seed
    # from the two cuffs so that the inner elbow follows the correct arm.
    points, ids = np.unique(pos, axis=0, return_inverse=True)
    triangles = ids.ravel()[indices.ravel()].reshape(-1, 3)
    a = triangles[points[triangles, 1].max(axis=1) < 1.18]
    graph = coo_matrix((np.ones(a.size), (a.ravel(), np.roll(a, 1, axis=1).ravel())),
                       shape=(len(points), len(points)))
    _, components = connected_components(graph, directed=False)
    cuffs = components[[points[:, 0].argmin(), points[:, 0].argmax()]]
    return np.isin(components[ids.ravel()], cuffs)


def shoulder_weights(pos, indices, skin, weight):
    # Diffuse across neighbouring faces at the armhole, including duplicated
    # UV vertices. Euclidean neighbours would glue a cuff to a belt pouch.
    points, ids = np.unique(pos, axis=0, return_inverse=True)
    ids = ids.ravel()
    a = ids[indices.ravel()].reshape(-1, 3)
    b = np.roll(a, 1, axis=1)
    graph = coo_matrix((np.ones(a.size), (a.ravel(), b.ravel())),
                       shape=(len(points), len(points))).tocsr()
    graph = graph + graph.T
    graph = graph.multiply(1 / np.maximum(1, graph.sum(axis=1).A)).tocsr()
    dense = np.zeros((len(points), len(names)))
    np.add.at(dense, (ids[:, None], skin), weight)
    dense /= dense.sum(axis=1, keepdims=True)
    x, y = abs(points[:, 0]), points[:, 1]
    blend = (fade(x, .062, .117) * (1 - fade(x, .27, .33))
             * fade(y, 1.086, 1.19) * (1 - fade(y, 1.41, 1.5)))[:, None]
    for _ in range(8):
        dense += .64 * blend * (graph @ dense - dense)
    affected = blend[ids, 0] > 0
    lifted = dense[ids[affected]]
    main = np.argsort(-lifted, axis=1)[:, :4]
    held = np.take_along_axis(lifted, main, axis=1)
    skin[affected] = main
    weight[affected] = held / held.sum(axis=1, keepdims=True)


def bind(part):
    # Weld only identical position/normal/UV triples, retaining seams and hard edges.
    rows = np.column_stack([np.array(part[key]).reshape(-1, n)
                            for key, n in [('positions', 3), ('normal', 3), ('uv', 2)]])
    unique, indices = np.unique(rows, axis=0, return_inverse=True)
    pos = unique[:, :3].copy()
    x, y, z = unique[:, :3].T
    ax = abs(x)
    jacket = part['name'] == 'BODY'
    if jacket:
        # In the source pose the belt pouches extend 216 mm from the centre.
        # The sleeve only approaches the torso above the elbow.
        sleeve = sleeve_mask(unique[:, :3], indices)
        arm = fade(ax, .18, .275) * fade(y, .89, 1.02)
        arm = np.where(sleeve, np.maximum(arm, .8 * (1 - fade(y, 1.123, 1.217))),
                       arm * fade(y, 1.104, 1.16))
        cuff = fade(ax, .30, .446)
        pos[:, 0] += np.sign(x) * arm * (.046 + .026 * cuff)
        pos[:, 1] += arm * (.122 - .042 * cuff) + (1 - arm) * fade(y, 1.265, 1.45) * .028
        pos[:, 2] -= .046 + arm * (.018 + .01 * cuff)
        pos[:, 2] -= .036 * fade(y, 1.31, 1.48) * (1 - arm)
        pos[:, 1] += .405 * np.maximum(.943 - y, 0) / (.943 - .368)
        pos[:, 0] *= 1 - .20 * (1 - fade(y, .37, .88))
        pos[:, 2] *= 1 - .1 * (1 - fade(y, .37, .88))
        # Restore the flare lost when shortening the original ankle-length
        # coat. Allow for the overlapping fronts and both raised thighs.
        open_edge = 1 - fade(pos[:, 1], .79, .947)
        pos[:, 0] *= 1 + .068 * open_edge
        pos[:, 2] -= open_edge * fade(-pos[:, 2], .002, .094) * (
            .040 + .024 * fade(abs(pos[:, 0]), .07, .14))
        # The hem follows the pelvis. Never blend the torso into an adjacent sleeve.
        region = np.where(sleeve | (arm > .25), np.sign(x), 0)
    else:
        pos[:, 0] += np.sign(x) * (.043 - .034 * fade(y, .5, .92)) * fade(ax, 0, .085)
        pos[:, 1] += .01 * (1 - fade(y, .1, .47))
        pos[:, 2] -= .097 - .061 * fade(y, .36, .86)
        # Compress only the cloth under the jacket, keeping the knee folds,
        # shins and soles in their original fit.
        tuck = fade(y, .625, .802)
        pos[:, 0] -= np.sign(x) * .014 * tuck * fade(ax, .095, .175)
        pos[:, 2] *= 1 - .19 * tuck
        region = np.sign(x)

    skin = np.zeros((len(pos), 4), dtype=int)
    weight = np.zeros_like(skin, dtype=float)
    for side in (-1, 0, 1):
        ids = np.where(region == side)[0]
        if not len(ids):
            continue
        if jacket:
            is_arm = np.char.find(primary, 'arm') >= 0
            keep = is_arm & (vertices[:, 0] * side > 0) if side else (
                ~is_arm & (vertices[:, 1] > .93) & (vertices[:, 1] < 1.49)
                & (abs(vertices[:, 0]) < .195))
        else:
            keep = (vertices[:, 1] < .97) & (vertices[:, 0] * side > 0)
        base = np.where(keep)[0]
        dist, refs = cKDTree(vertices[base]).query(pos[ids], k=8)
        for i, d, nearby in zip(ids, dist, base[refs]):
            factors = weights[nearby] / np.maximum(d[:, None], .006) ** 2
            influence = np.bincount(joints[nearby].ravel(), weights=factors.ravel(), minlength=len(names))
            top = np.argsort(-influence)[:4]
            skin[i] = top
            weight[i] = influence[top] / influence[top].sum()

    if jacket:
        shoulder_weights(pos, indices, skin, weight)
    else:
        # A raised thigh folds the cloth beneath the waistband. Transfer the
        # front pleat gradually to the same anchor as the pinned jacket edge.
        fold = .84 * fade(pos[:, 1], .719, .865) * fade(-pos[:, 2], .004, .078)
        fronts = np.flatnonzero(fold > 0)
        anchor = np.flatnonzero(names == 'spine05').item()
        for i in fronts:
            row = np.bincount(skin[i], weights=weight[i], minlength=len(names)) * (1 - fold[i])
            row[anchor] += fold[i]
            skin[i] = np.argsort(-row)[:4]
            weight[i] = row[skin[i]] / row[skin[i]].sum()
    assert np.isfinite(pos).all() and np.allclose(weight.sum(axis=1), 1)
    normals = refit_normals(unique[:, :3], pos, unique[:, 3:6], indices)
    part.update(positions=pos.round(6).ravel().tolist(), indices=indices.ravel().tolist(),
                normal=normals.round(6).ravel().tolist(), uv=unique[:, 6:].ravel().tolist(),
                skinIndex=skin.ravel().tolist(), skinWeight=weight.round(6).ravel().tolist())
    print(part['name'], len(pos), 'vertices')
    return part


if __name__ == '__main__':
    outfit = [bind(part) for part in pieces if part['name'] in ('BODY', 'PIERNAS')]
    (root / 'greatcoat/foundry.json').write_text(json.dumps(outfit, separators=(',', ':')))
