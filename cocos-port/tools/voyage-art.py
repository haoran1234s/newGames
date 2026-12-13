"""Rebuild the orthographic toys with Blender 4.3: blender -b -t 4 -P tools/voyage-art.py"""
import json
import math
from pathlib import Path
import uuid

import bpy
from mathutils import Vector

ART = Path(__file__).resolve().parents[1] / 'assets/game-art/art'
manifest = json.loads((ART / 'manifest.json').read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 12
scene.cycles.use_denoising = True
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.render.image_settings.color_mode = 'RGBA'
scene.view_settings.view_transform = 'Standard'
scene.world = bpy.data.worlds.new('Cream')
scene.world.color = (.68, .59, .52)
bpy.ops.object.camera_add()
camera = scene.camera = bpy.context.object
camera.data.type = 'ORTHO'


def aim(obj, target=(0, 0, 0)):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat('-Z', 'Y').to_euler()


for xyz, power, size in [((-4, -5, 7), 720, 5), ((4, 2, 4), 430, 3), ((1, -4, 1), 55, 3)]:
    bpy.ops.object.light_add(type='AREA', location=xyz)
    light = bpy.context.object
    aim(light)
    light.data.energy = power
    light.data.shape = 'DISK'
    light.data.size = size

ink, milk, blush, gold = '50291e', 'fff3de', 'ff838b', 'ffb038'
sea, cherry, mint, sky = '237b94', 'df454d', '60d9b2', '83d3ff'
materials = {}


def finish(color):
    obj = bpy.context.object
    if color not in materials:
        mat = bpy.data.materials.new(color)
        mat.use_nodes = True
        shader = mat.node_tree.nodes['Principled BSDF']
        shader.inputs['Base Color'].default_value = [pow(v / 255, 2.2) for v in bytes.fromhex(color)] + [1]
        shader.inputs['Roughness'].default_value = .32
        shader.inputs['Coat Weight'].default_value = .18
        materials[color] = mat
    obj.data.materials.append(materials[color])
    return obj


def ball(color, xyz, scale):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=40, ring_count=24, location=xyz)
    obj = finish(color)
    obj.scale = scale if isinstance(scale, tuple) else (scale,) * 3
    bpy.ops.object.shade_smooth()
    return obj


def block(color, xyz, size, radius=.07):
    bpy.ops.mesh.primitive_cube_add(size=1, location=xyz)
    obj = finish(color)
    obj.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bevel = obj.modifiers.new('Icing', 'BEVEL')
    bevel.width = radius
    bevel.segments = 5
    obj.modifiers.new('Normals', 'WEIGHTED_NORMAL')
    return obj


def line(color, a, b, radius):
    delta = Vector(b) - Vector(a)
    bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=radius, depth=delta.length,
                                       location=(Vector(a) + Vector(b)) / 2)
    finish(color).rotation_euler = delta.to_track_quat('Z', 'Y').to_euler()
    for pos in (a, b):
        ball(color, pos, radius)


def render(group, name, size, span, camera_xyz, center=(0, 0, 0)):
    camera.location = camera_xyz
    aim(camera, center)
    camera.data.ortho_scale = span
    scene.render.resolution_x = scene.render.resolution_y = size
    path = ART / 'shells' / group / (name + '.png')
    path.parent.mkdir(exist_ok=True)
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    manifest['sprites']['voyage/' + name] = dict(file=path.relative_to(ART).as_posix(),
        w=size, h=size, anchorX=.5, anchorY=.5, left=-size/6, top=-size/6)
    for obj in list(scene.objects):
        if obj.type == 'MESH':
            bpy.data.objects.remove(obj, do_unlink=True)


def doll(kind, face):
    icing = dict(cat='ffae41', bear='ff9eb3', rabbit='fff9f2')[kind]
    ball(icing, (0, 0, 0), (1, .82, .9))
    for side in (-1, 1):
        x = side * .56
        if kind == 'cat':
            for y, radius, color in [(0, .33, icing), (-.116, .21, blush)]:
                bpy.ops.mesh.primitive_cone_add(vertices=3, radius1=radius, radius2=.055,
                                                depth=radius * 1.93, location=(x, y, .73))
                ear = finish(color)
                ear.rotation_euler[1] = side * .31
                bevel = ear.modifiers.new('Soft tip', 'BEVEL')
                bevel.width, bevel.segments = .058, 4
        else:
            height = .49 if kind == 'rabbit' else .27
            z = .88 if kind == 'rabbit' else .68
            for y, r, color in [(0, .265, icing), (-.103, .16, blush)]:
                ear = ball(color, (x, y, z), (r, r, height * (r / .265) ** .6))
                ear.rotation_euler[1] = side * .28
        ball(blush, (side * .56, -.683, -.15), (.147, .04, .084))
        x = side * .344
        if face in ('normal', 'shock'):
            ball(ink, (x, -.774, .08), (.086, .065, .104))
            ball(milk, (x - .022, -.838, .117), .023)
        else:
            for d in (-1, 1):
                line(ink, (x, -.81, .13 if face == 'happy' else .06), (x + d * .084, -.805, .043), .028)
    if kind != 'rabbit':
        ball(milk, (0, -.766, -.208), (.399, .104, .273))
    if kind == 'bear':
        ball(ink, (0, -.884, -.088), (.087, .046, .048))
    if face == 'shock':
        ball(ink, (0, -.875, -.23), (.091, .04, .118))
    else:
        ball(ink, (0, -.872, -.225), (.163, .04, .117))
        ball(cherry, (0, -.901, -.264), (.111, .024, .061))
    # A two-piece postal cap with a brass badge.
    ball(sea, (0, -.32, .854), (.445, .4, .163))
    ball('235273', (0, -.61, .796), (.408, .28, .067))
    ball(gold, (0, -.716, .88), .087)
    render('voyage-cast', kind + '-' + face, 128, 2.48, (0, -8, 1), (0, 0, .13))


def letter(x, y, z):
    block(milk, (x, y, z), (1, .14, .65))
    for side in (-1, 1):
        line(sea, (x + side * .43, y - .08, z + .24), (x, y - .08, z - .04), .026)
    ball(cherry, (x, y - .12, z - .03), .102)


def landmark(i):
    roof = [mint, cherry, sea, '9679cc', blush, '6157a6', '35b0ac', mint, '5067be', cherry][i]
    block('8e603d', (0, 0, .12), (2.54, 1.83, .28), .13)
    block('f9ce8d', (0, 0, .27), (2.58, 1.84, .18))
    if i in (0, 3, 5):
        for side in (-1, 1):
            block(gold, (side * .93, .18, 1.01), (.24, .34, 1.35))
        block(roof, (0, .18, 1.74), (2.39, .59, .37), .17)
        if i == 5:
            block(ink, (0, .05, 1.13), (1.84, .2, 1.25))
            block(sky, (0, -.07, 1.13), (1.64, .1, 1.06))
            ball(gold, (.39, -.133, 1.31), .206)
        if i == 3:
            for k in range(5):
                block([cherry, gold, mint, sky, blush][k], ((k-2)*.31, -.43, .48), (.28, .82-k*.076, .18))
        for k in range(7):
            ball([milk, gold, blush][k % 3], ((k-3)*.32, -.13, 1.73), .094)
    elif i == 1:
        for k in range(4):
            block(milk if k % 2 == 0 else cherry, (0, 0, .55 + k*.32), (1.13-k*.08, 1.13-k*.08, .36))
        block(sea, (0, 0, 1.84), (1.33, 1.33, .16))
        ball(gold, (0, 0, 2.04), .36)
        ball(cherry, (0, 0, 2.3), (.59, .59, .16))
    elif i in (6, 9):
        block(roof, (0, 0, .81), (2.19, 1.38, .71), .17)
        for side in (-1, 1):
            for x in (-.68, .68):
                ball(ink, (x, side*.69, .62), (.33, .15, .33))
                ball(gold, (x, side*.8, .62), (.193, .1, .193))
        if i == 6:
            block(milk, (-.54, 0, 1.48), (.79, 1.06, .84))
            block(cherry, (-.54, 0, 1.9), (1.05, 1.3, .24))
            block(sea, (-.54, -.55, 1.48), (.54, .09, .49))
            block(gold, (.5, 0, 1.41), (.45, .45, .8))
        else:
            for x in (-.93, 0, .93):
                line(gold, (x, .47, .99), (x, .47, 1.72), .045)
                ball(blush if x else gold, (x, .47, 1.83), .251)
    else:
        block(milk, (0, 0, .94), (1.98, 1.27, 1.18), .135)
        block(roof, (0, 0, 1.59), (2.31, 1.62, .34), .136)
        block('b96b43', (-.34, -.628, .81), (.601, .15, .94))
        ball(gold, (-.22, -.743, .81), .066)
        for side in (-1, 1):
            block(sky, (.99*side, 0, .97), (.09, .791, .53))
        block(sky, (.49, -.65, 1.04), (.613, .09, .47))
        for k in range(9):
            block(milk if k % 2 else roof, ((k-4)*.234, -.796, 1.485), (.235, .424, .246))
        if i == 2:
            letter(0, -.22, 1.986)
            block(cherry, (.93, -.83, .704), (.43, .34, .77), .12)
            block(ink, (.93, -1, .86), (.26, .05, .075))
        elif i == 4:
            for k in range(3):
                ball([mint, blush, gold][k], ((k-1)*.54, 0, 1.78), .34)
        elif i == 7:
            ball(sky, (0, 0, 1.71), (.97, .67, .6))
            for x in (-.98, .98):
                ball(mint, (x, -.76, .62), .275)
                ball(blush, (x, -.87, .79), .157)
        else:
            ball('473d81', (0, 0, 1.75), (.79, .691, .632))
            line(gold, (0, -.26, 1.88), (.83, -.81, 2.27), .18)
            ball(sky, (.85, -.83, 2.28), .163)
    render('voyage-islands', 'island-' + str(i), 192, 3.55, (3.8, -9, 5), (0, 0, 1.11))


for model in ('cat', 'bear', 'rabbit'):
    for expression in ('normal', 'blink', 'shock', 'happy'):
        doll(model, expression)
for index in range(10):
    landmark(index)
letter(0, 0, 0)
render('voyage-cast', 'mail', 96, 1.17, (1, -8, 2))
block(cherry, (0, 0, 0), (1.5, 1, 1.06), .22)
block(sky, (0, -.49, .034), (1.15, .171, .62), .084)
for x in (-.41, .41):
    ball(ink, (x, -.429, -.51), .207)
    ball(gold, (x, -.563, -.51), .112)
ball(gold, (0, 0, .56), (.32, .32, .128))
ball(mint, (0, 0, .63), .219)
render('voyage-cast', 'carriage', 96, 1.76, (0, -8, 1))

# Interchangeable mechanisms. Keep the readable number and timing cues in the HUD.
for i in range(10):
    angle = i * math.tau / 10
    tooth = block(gold, (.84 * math.sin(angle), 0, .84 * math.cos(angle)), (.31, .35, .48))
    tooth.rotation_euler[1] = angle
for color, radius, y in [(gold, .86, 0), (cherry, .62, -.1), (milk, .45, -.2)]:
    ball(color, (0, y, 0), (radius, .18, radius))
render('voyage-cast', 'gear', 156, 2.32, (0, -8, 1))

for i in range(6):
    angle = i * math.tau / 6
    petal = ball(blush, (.53 * math.sin(angle), 0, .53 * math.cos(angle)), (.37, .27, .5))
    petal.rotation_euler[1] = angle
ball(gold, (0, -.23, 0), (.49, .28, .49))
for x in (-.14, .14):
    ball(ink, (x, -.5, .02), .052)
render('voyage-cast', 'bloom', 120, 2.26, (0, -8, 1))

for i in range(-3, 4):
    rib = ball('b096e9' if i % 2 else 'd3b6ff', (i * .23, 0, .16 - .05 * i ** 2), (.26, .24, .72))
    rib.rotation_euler[1] = i * .33
ball(milk, (0, -.29, -.21), (.48, .39, .49))
ball(blush, (0, -.42, -.63), (.69, .26, .15))
render('voyage-cast', 'shell', 120, 2.26, (0, -8, 1))

block(gold, (0, 0, -.38), (1.38, .95, .26), .12)
block(cherry, (0, 0, -.22), (1.18, .82, .22))
ball(cherry, (0, 0, .21), (.23, .23, .46))
ball(cherry, (0, 0, .58), (.48, .48, .32))
ball(gold, (0, -.46, .59), (.16, .06, .16))
render('voyage-cast', 'stamp', 112, 2, (3, -8, 3))

# Keep the souvenirs off the initial loading path and out of the garden atlas.
def souvenir(name, span=2.2):
    render('voyage-cargo', name, 120, span, (1, -8, 2))


for side in (-1, 1):
    block(gold, (0, 0, side * .69), (.91, .73, .21))
ball(cherry, (0, 0, 0), (.89, .65, .74))
for x in (-.51, 0, .51):
    ball('ff7950', (x, -.19, 0), (.24, .51, .7))
line(gold, (0, 0, -.72), (0, 0, -1), .08)
souvenir('lantern', 2.36)

ball('ead7ff', (0, 0, 0), .89)
ball(milk, (-.24, -.79, .31), .166)
ball(milk, (.06, -.88, .19), .072)
souvenir('pearl')

block('ab623d', (0, 0, -.29), (1.52, 1.21, .91), .2)
for z, color in [(-.32, milk), (.13, blush), (.29, milk)]:
    block(color, (0, 0, z), (1.56, 1.24, .21), .1)
ball(cherry, (0, 0, .58), .32)
ball(mint, (.23, 0, .82), (.26, .1, .12))
souvenir('cake', 2.35)

line(gold, (-.25, 0, .21), (.66, 0, -.7), .144)
line(gold, (.47, 0, -.52), (.19, 0, -.8), .112)
ball(gold, (-.37, 0, .36), (.59, .25, .59))
ball(sea, (-.37, -.23, .36), (.33, .15, .33))
ball(sky, (-.44, -.36, .48), .087)
souvenir('key')

for i in range(6):
    angle = math.tau * i / 6
    line(sky, (0, 0, 0), (.84 * math.sin(angle), 0, .84 * math.cos(angle)), .11)
    ball(milk, (.84 * math.sin(angle), 0, .84 * math.cos(angle)), .152)
ball('ab96f0', (0, -.09, 0), .42)
ball(milk, (0, -.35, 0), .215)
souvenir('snow')

for i in range(5):
    angle = math.tau * i / 5
    ray = ball(gold, (.5 * math.sin(angle), 0, .5 * math.cos(angle)), (.31, .31, .53))
    ray.rotation_euler[1] = angle
ball(gold, (0, 0, 0), .68)
for x in (-.22, .22):
    ball(ink, (x, -.63, .1), (.068, .068, .12))
    ball(blush, (x * 1.6, -.59, -.08), (.118, .05, .062))
souvenir('star')

for i in range(8):
    angle = math.tau * i / 8
    color = [blush, milk, gold, mint][i % 4]
    ball(color, (.71 * math.sin(angle), 0, .71 * math.cos(angle)), .31)
    ball(gold, (.71 * math.sin(angle), -.27, .71 * math.cos(angle)), .096)
souvenir('wreath')

for x, z in [(-.5, -.56), (.57, -.35)]:
    ball('9e6cdb', (x, 0, z), (.41, .27, .32))
    line('684097', (x + .25, 0, z), (x + .25, 0, z + 1.17), .108)
line('684097', (-.25, 0, .61), (.82, 0, .82), .15)
souvenir('notes', 2.3)

# Sweet shop, toy bay, greenhouse and parade deliveries.
block('ee9026', (0, 0, -.12), (1.46, 1.19, 1.38), .42)
block(milk, (0, -.586, -.15), (.89, .1, .62), .05)
block(cherry, (0, 0, .59), (1.36, 1.16, .29), .13)
for x in (-.16, .16):
    ball(sky, (x, -.67, .04), (.14, .07, .18))
ball(ink, (0, -.69, -.15), (.29, .072, .17))
ball(gold, (0, -.73, -.15), (.11, .067, .17))
souvenir('honey')

ball(milk, (0, 0, -.57), (.98, .9, .16))
for i in range(8):
    a = i * math.pi / 4
    ball('db7af5', (.43 * math.cos(a), .43 * math.sin(a), -.06), (.33, .33, .56))
ball(blush, (0, 0, .62), .3)
ball(mint, (.26, 0, .68), (.3, .15, .1))
souvenir('jelly')

block(sky, (0, 0, -.16), (1.48, 1.22, 1.3), .16)
for side in (-1, 1):
    ball(gold, (side * .38, 0, .5), (.28, .28, .22))
    line(milk, (0, -.63, .22), (side * .3, -.63, -.49), .092)
line(milk, (-.21, -.63, -.27), (.21, -.63, -.27), .08)
souvenir('block')

ball(cherry, (0, 0, 0), (.34, .97, .34))
block(gold, (0, -.1, 0), (2.36, .38, .16), .08)
block(gold, (0, .72, .12), (1.04, .32, .15))
block(sea, (0, .64, .43), (.1, .43, .56))
ball(sky, (0, -.22, .26), (.23, .39, .23))
line(milk, (-.45, -.94, .38), (.45, -.94, -.38), .085)
ball(gold, (0, -1, 0), .16)
render('voyage-cargo', 'plane', 120, 2.83, (4, -7, 5))

for flower in (False, True):
    block('e5865d', (0, 0, -.5), (.89, .79, .68), .15)
    block(gold, (0, 0, -.22), (1.05, .91, .26), .11)
    line('329f76', (0, 0, -.14), (0, 0, .46), .087)
    for side in (-1, 1):
        leaf = ball(mint, (side * .39, 0, .22), (.48, .23, .18))
        leaf.rotation_euler[1] = -side * .58
    if flower:
        for x in (-.21, 0, .21):
            ball(cherry if x else blush, (x, abs(x), .65), (.23, .25, .35))
    souvenir('bud' if flower else 'sprout')

line(sea, (-.6, 0, -.86), (-.6, 0, .83), .087)
ball(gold, (-.6, 0, .84), .16)
for i in range(3):
    block([cherry, gold, mint][i], (.1 - .09 * i, 0, .52 - i * .29), (1.39 - .18 * i, .2, .31))
souvenir('flag')

# Model only the glazed lip. The animated water and playfield show through the centre.
for paint, width, z in [('b37352', .065, -.04), ('ffd690', .055, .015), (milk, .023, .065)]:
    for side in (-1, 1):
        block(paint, (0, side * .94, z), (1.87, width, .067), .03)
        block(paint, (side * .94, 0, z), (width, 1.87, .067), .03)
for x in (-.927, .927):
    for y in (-.927, .927):
        ball(sea, (x, y, .07), .067)
        ball(gold, (x, y, .116), .041)
render('voyage-cast', 'rim', 576, 2.02, (0, 0, 8))

# Keep UUIDs stable when regenerating from a fresh checkout.
template = json.loads((ART / 'atlas/items/gift-box.png.meta').read_text())
for path in sorted((ART / 'shells').glob('voyage-*/*.png')):
    uid = str(uuid.uuid5(uuid.NAMESPACE_URL, 'newGames/' + path.relative_to(ART).as_posix()))
    meta = json.loads(json.dumps(template).replace(template['uuid'], uid).replace('gift-box', path.stem))
    frame = meta['subMetas']['f9941']['userData']
    size = manifest['sprites']['voyage/' + path.stem]['w']
    for key in ('width', 'height', 'rawWidth', 'rawHeight'):
        frame[key] = size
    # The source frame is rectangular. Preserve the full square canvas and its pivot.
    half = size / 2
    frame['trimType'] = 'none'
    frame['vertices'].update(
        rawPosition=[-half, -half, 0, half, -half, 0, -half, half, 0, half, half, 0],
        uv=[0, size, size, size, 0, 0, size, 0],
        minPos=[-half, -half, 0],
        maxPos=[half, half, 0],
    )
    path.with_suffix('.png.meta').write_text(json.dumps(meta, indent=2) + '\n')
    folder = path.parent
    folder_meta = folder.with_suffix('.meta')
    if not folder_meta.exists():
        data = json.loads((ART / 'shells/garden.meta').read_text())
        data['uuid'] = str(uuid.uuid5(uuid.NAMESPACE_URL, 'newGames/' + folder.name))
        folder_meta.write_text(json.dumps(data, indent=2) + '\n')
manifest['count'] = len(manifest['sprites'])
(ART / 'manifest.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')
