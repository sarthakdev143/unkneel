// UNKNEEL canonical data shapes. Typedefs only: this module has no runtime
// exports. Import a type with:
//   /** @typedef {import('../shared/types.js').PlayerState} PlayerState */
// docs/CONTRACT.md section 3 mirrors this file; if they ever differ, this file wins.

// ============================================================ primitives ===

/**
 * Any object with numeric x, y, z (plain object or THREE.Vector3).
 * @typedef {{x:number, y:number, z:number}} Vec3Like
 */
/** @typedef {[number, number, number]} Vec3Tuple  [x, y, z] metres (map data) */
/** @typedef {[number, number]} Vec2Tuple  [x, z] metres (map data) */
/** @typedef {0|1|2} TeamId  0 none / FFA, 1 ALPHA, 2 BRAVO */
/** @typedef {'tdm'|'ffa'|'bomb'|'sitehold'|'zombies'} ModeId */
/** @typedef {'kr7'|'warden'|'vesper'|'hammer'|'longbow'|'bulwark'|'p9'|'judge'|'meridian'|'cinder'|'mantis'|'hydra'} WeaponId */
/** @typedef {'frag'|'flash'|'smoke'} EquipmentId */
/** @typedef {WeaponId|'knife'|'frag'|'fall'|'world'|'prop'|'bomb'|'zombie'} CauseId  what dealt damage / killed */

// ================================================================ loadout ===

/**
 * @typedef {Object} Loadout
 * @property {WeaponId} primary    one of PRIMARY_IDS
 * @property {WeaponId} secondary  one of SECONDARY_IDS
 * @property {'flash'|'smoke'} tactical
 */
/**
 * @typedef {Object} LoadoutPreset
 * @property {string} id   'assault'|'cqb'|'breacher'|'marksman'|'recon'|'precision'|'sweeper'|'support'
 * @property {string} name
 * @property {string} desc
 * @property {Loadout} loadout
 */

// =============================================================== economy ===

/**
 * A player's economy (CONTRACT 6.9): what the server says about the player's credits and the kit
 * they carry this match.
 * @typedef {Object} EconomyState
 * @property {number} credits       the balance, never above CREDIT_CAP
 * @property {number} lossStreak    the rounds lost in a row (a win clears it)
 * @property {Loadout} loadout      the kit the player carries this match
 * @property {{primary: number, secondary: number, tactical: number}} paid  what was paid for each slot's item in this buy phase (0 for the kit the player brought)
 * @property {boolean} hasDefuseKit  whether the defuse kit (6.10) was bought this buy phase (PROTOCOL 38)
 */

// ================================================================ weapons ===

/**
 * Client view recoil parameters (radians).
 * @typedef {Object} RecoilDef
 * @property {number} vertical    upward kick per shot
 * @property {number} horizontal  horizontal amplitude
 * @property {number[]} climb     vertical multiplier per burst index (last value repeats)
 * @property {number[]} pattern   horizontal bias per burst index, -1..1 (loops)
 * @property {number} adsMult     kick multiplier at full ADS
 * @property {number} crouchMult  kick multiplier while crouched
 * @property {number} recovery    rad/s the view returns toward the pre-burst aim
 * @property {number} resetTime   seconds without firing after which burstShots resets to 0
 * @property {number} punch       visual-only camera punch per shot (does not move the aim)
 */
/**
 * @typedef {Object} WeaponDef
 * @property {WeaponId} id
 * @property {number} index           wire index (position in WEAPON_IDS)
 * @property {string} name            display name
 * @property {'ar'|'br'|'smg'|'shotgun'|'sniper'|'dmr'|'lmg'|'pistol'|'revolver'|'launcher'} class
 * @property {string} classLabel      e.g. 'ASSAULT RIFLE'
 * @property {'primary'|'secondary'|'special'} slotType
 * @property {string} desc            one-line loadout description
 * @property {string} caliber         flavour label
 * @property {'auto'|'semi'|'bolt'|'pump'} fireMode
 * @property {string} fireModeLabel   'AUTO'|'SEMI'|'BOLT'|'PUMP'
 * @property {number} magSize
 * @property {number} reserve         reserve ammo at spawn
 * @property {number} rpm
 * @property {number} fireInterval    60 / rpm seconds
 * @property {number} pellets         projectiles per shot
 * @property {number} pelletSpread    extra cone half-angle for multi-pellet weapons (rad)
 * @property {number} dmgNear         damage per pellet up to rangeNear
 * @property {number} dmgFar          damage per pellet from rangeFar
 * @property {number} rangeNear       metres
 * @property {number} rangeFar        metres
 * @property {number} maxRange        metres; bullets vanish beyond
 * @property {number} headMult
 * @property {number} limbMult
 * @property {number} penPower        penetration power (see ballistics.penetrationCost)
 * @property {number} adsTime         seconds hip -> full ADS (same back)
 * @property {number} adsZoom         optical magnification at full ADS
 * @property {number[]} zoomSteps     lens zoom steps the player picks from while scoped (ascending, includes adsZoom); [] = fixed at adsZoom
 * @property {number} adsMoveMult     move speed multiplier at full ADS
 * @property {'irons'|'bead'|'reddot'|'holo'|'scope3x'|'scope4x'|'scope8x'} optic
 * @property {boolean} scopeOverlay   true: full-screen scope overlay replaces the model at full ADS
 * @property {number} mobility        move speed multiplier
 * @property {number} sprintOutTime   seconds after sprint before the weapon can fire
 * @property {number} drawTime        seconds to raise
 * @property {number} holsterTime     seconds to lower
 * @property {'mag'|'shell'} reloadType
 * @property {number} reloadTime          mag: total seconds with a round chambered
 * @property {number} reloadAmmoAt        mag: time the ammo is added (cancel before = nothing happens)
 * @property {number} reloadEmptyTime     mag: total seconds from empty
 * @property {number} reloadEmptyAmmoAt   mag: ammo-in time from empty
 * @property {number} reloadStartTime     shell: seconds before the first shell cycle
 * @property {number} shellTime           shell: seconds per shell cycle
 * @property {number} shellAmmoAt         shell: time within a cycle the shell is added
 * @property {number} reloadEndTime       shell: seconds to finish
 * @property {number} reloadEndEmptyTime  shell: finish time when the reload began empty (includes the action: the pump's stroke, or the bolt's cycle)
 * @property {number} cycleTime       bolt / pump: seconds of the manual cycle (0 for others)
 * @property {number} cycleDelay      bolt / pump: seconds between the shot and the cycle starting
 * @property {number} hipSpread       cone half-angle, hip, standing still (rad)
 * @property {number} adsSpread       at full ADS (rad)
 * @property {number} moveSpread      added at full walk speed, hip (rad)
 * @property {number} adsMoveSpread   added at full walk speed, ADS (rad)
 * @property {number} airSpread       added while airborne (rad)
 * @property {number} crouchSpreadMult multiplier on hipSpread while crouched
 * @property {number} bloomPerShot    added to PlayerState.bloom per shot (rad)
 * @property {number} bloomMax        (rad)
 * @property {number} bloomDecay      rad/s
 * @property {number} adsBloomMult    bloom multiplier at full ADS
 * @property {RecoilDef} recoil
 * @property {number} tracerEvery     draw a tracer every Nth shot (1 = all, 0 = never)
 * @property {'rifle'|'pistol'|'shotgun'|'none'} shell   ejected casing type
 * @property {'fire'|'cycle'|'none'} ejectOn             when the casing leaves
 * @property {'ar'|'br'|'smg'|'shotgun'|'sniper'|'dmr'|'lmg'|'pistol'|'revolver'} soundClass
 * @property {number} loudness        metres at which bots hear the shot
 * @property {'rifle'|'smg'|'shotgun'|'sniper'|'lmg'|'pistol'|'launcher'} holdPose  third-person hold
 * @property {'mag_rifle'|'mag_smg'|'shell'|'mag_bolt'|'belt_box'|'mag_pistol'|'cylinder'|'launcher'} reloadStyle  choreography id
 * @property {'bolt'|'slide'|'pump'|'bolt_manual'|'cylinder'|'none'} action  the part that cycles when firing
 * @property {string[]} parts         animatable named parts the weapon model must expose
 * @property {string[]} anchors       anchor nodes the weapon model must expose (the five common ones + 'port' / 'load' on hand-loaded weapons)
 * @property {number} length          overall model length in metres
 * @property {number} weight          kg (viewmodel inertia)
 * @property {{damage:number, range:number, fireRate:number, mobility:number, control:number}} ui  stat bars 0..100
 */
/**
 * @typedef {Object} EquipmentDef
 * @property {EquipmentId} id
 * @property {number} index           wire index (position in EQUIPMENT_IDS)
 * @property {string} name
 * @property {'lethal'|'tactical'} slot
 * @property {string} desc
 * @property {number} count           carried at spawn
 * @property {boolean} cookable
 * @property {number} fuse            seconds from release (frag: from cook start) to detonation
 * @property {number} radius          frag: damage radius; flash: max effect distance; smoke: cloud radius
 * @property {number} innerRadius     frag: full damage inside
 * @property {number} maxDamage
 * @property {number} minDamage       frag: damage at the edge of radius
 * @property {number} throwSpeed      m/s
 * @property {number} throwLoft       radians added to the aim pitch
 * @property {number} inheritVelocity fraction of the thrower's horizontal velocity added
 * @property {number} gravity         m/s^2
 * @property {number} restitution     bounce factor (multiplied with the surface bounce)
 * @property {number} rollFriction    1/s horizontal damping while rolling
 * @property {number} duration        smoke: cloud lifetime seconds
 * @property {number} growTime        smoke: seconds to reach full radius
 * @property {number} fadeTime        smoke: seconds of final fade
 * @property {number} fullRadius      flash: full effect inside this distance
 * @property {number} maxDuration     flash: seconds at intensity 1
 * @property {number} minDuration     flash: seconds at the weakest effect
 * @property {number} behindMult      flash: intensity multiplier when facing away
 * @property {number} loudness        metres at which bots hear the detonation
 */
/**
 * One knife attack (meleeParams(kind) in shared/weapons.js): QUICK (the V
 * melee, the top-level MeleeDef numbers), SLASH or STAB.
 * @typedef {Object} MeleeAttackDef
 * @property {number} damage
 * @property {number} reach        metres from the eye
 * @property {number} halfAngle    cone half-angle (rad)
 * @property {number} cooldown     seconds from this attack's start until any melee may start again
 * @property {number} swingTime    seconds the swing occupies the hands (no fire / ADS / reload / throw / switch)
 * @property {number} strikeDelay  seconds from the start to the hit test (meleeStrike)
 */
/**
 * The knife: the quick melee (V, from any weapon) and weapon 3 (KNIFE_SLOT).
 * @typedef {Object} MeleeDef
 * @property {'knife'} id
 * @property {string} name
 * @property {string} desc
 * @property {number} reach        quick melee: metres from the eye
 * @property {number} halfAngle    quick melee: cone half-angle (rad)
 * @property {number} damage       quick melee
 * @property {number} cooldown     quick melee: seconds between swings
 * @property {number} swingTime    quick melee: seconds the swing occupies the hands (no fire / ADS / reload / throw)
 * @property {number} strikeDelay  quick melee: seconds from swing start to the hit test
 * @property {number} loudness
 * @property {number} drawTime     seconds to bring the knife up as weapon 3
 * @property {number} holsterTime  seconds to put it away for a gun
 * @property {number} speedMult    movement speed factor while the knife is out (a gun's `mobility`)
 * @property {number} backstabCos  any knife hit is a back-stab (lethal) when the horizontal way from attacker to victim and the victim's facing have at least this dot (isBackstab)
 * @property {number} backstabMinDist  ... and the two are at least this far apart horizontally (metres)
 * @property {number} backstabDamage   a back-stab deals at least this much whatever the attack's own number (meleeDamage): the one-hit kill is the knife's own, not the quick melee's (CRITIQUE 8.2)
 * @property {number} coneMax      the widest any attack's cone gets once widened toward the body by atan(body radius / distance): the torso's, over the head the head's (rad; meleeTarget)
 * @property {MeleeAttackDef} slash  fire with the knife out (repeated while held)
 * @property {MeleeAttackDef} stab   ADS with the knife out
 */

// ================================================================== world ===

/**
 * @typedef {Object} SurfaceDef
 * @property {string} id
 * @property {number} index     wire index (position in SURFACE_IDS)
 * @property {string} name
 * @property {'concrete'|'dirt'|'sand'|'gravel'|'metal'|'wood'|'tile'|'soft'} footstep
 * @property {'stone'|'plaster'|'dirt'|'sand'|'metal'|'wood'|'glass'|'rubber'|'soft'} impact
 * @property {number} penCost   penetration cost per metre (Infinity = impenetrable)
 * @property {number} bounce    grenade restitution 0..1
 * @property {number[]} tints   sRGB 0xRRGGBB palette, entry 0 is the default
 */
/**
 * @typedef {Object} PropBox  collision box in prop-local space
 * @property {Vec3Tuple} min
 * @property {Vec3Tuple} max
 * @property {string} surface  surface id
 * @property {number} pen      fixed penetration cost (Infinity = impenetrable)
 * @property {boolean} decals  the visible faces coincide with this box (within 2 cm): bullet-hole decals may be placed on it
 * @property {boolean} clip    player clip: stops movement only (bullets, sight and decals pass); may rise above the model
 */
/**
 * @typedef {Object} PropDef
 * @property {string} id
 * @property {number} index
 * @property {string} name
 * @property {'container'|'crate'|'barrier'|'vehicle'|'industrial'|'street'|'furniture'|'nature'} category
 * @property {Vec3Tuple} size        visual bounding size [x, y, z] in local space
 * @property {string} surface        default surface id of its collision boxes
 * @property {boolean} collide       false: purely decorative, no collision solids at all
 * @property {boolean} bulletPass    true: its solids block players but not bullets / sight
 * @property {boolean} penetrable    true: at least one box has a finite pen cost
 * @property {number} pen            default fixed penetration cost of its boxes (Infinity = impenetrable)
 * @property {PropBox[]} boxes       empty when collide is false
 * @property {Array<{min:Vec3Tuple, max:Vec3Tuple}>} sight  drawn parts no box covers that cannot be seen through (foliage, cloth, a sign panel): each becomes a SightBlocker; empty for most props
 * @property {string[]} variants     visual variants; ['default'] when there is only one
 * @property {boolean} anyYaw        true: may be placed at any yaw (only non-colliding props; their sight boxes are centred squares and do not turn)
 * @property {string|null} emitter   looping audio emitter id: 'generator'|'ac'|'fire'|null
 * @property {{offset:Vec3Tuple, color:number, intensity:number, range:number, flicker:number}|null} light  auto-added LightDef
 * @property {boolean} sway          has wind-animated parts
 * @property {boolean} decals        at least one box takes bullet-hole decals (see PropBox.decals)
 * @property {number} hp             hit points; 0: it cannot be destroyed (CONTRACT 6.4 "Destructible props")
 * @property {number} blast          the blast of the prop that goes up, as a multiple of PROP_BLAST
 * @property {string} desc           one-line visual description (the visual brief)
 * @property {string|null} kit       the map kit whose pack draws it (CONTRACT 9.7, Kit packs); null: a procedural builder in client/src/world/props/
 */
/** @typedef {'floor'|'wall'|'roof'|'block'|'step'|'trim'|'barrier'|'prop'} SolidKind */
/**
 * Axis-aligned box. ALL collision in the game is made of these.
 * @typedef {Object} Solid
 * @property {Vec3Tuple} min
 * @property {Vec3Tuple} max
 * @property {string} surface        surface id
 * @property {number} surfaceIndex   SURFACES[surface].index
 * @property {number} tint           resolved sRGB 0xRRGGBB
 * @property {number} flags          SOLID.* bits (NO_DECAL is set by the builder on ramp steps, barriers and prop boxes without `decals`)
 * @property {number} pen            -1: cost derived from surface and path length; >= 0: fixed cost (Infinity = never)
 * @property {SolidKind} kind
 * @property {number} prop           index into MapDef.props for kind 'prop', else -1
 * @property {number} [bevel]        drawn with its visible edges rounded off by this many metres (a cut block: 0.03-0.05;
 *                                   collision stays the box; client/src/world/staticWorld.js)
 */
/**
 * Axis-aligned box that stops the eye and nothing else: a bush, cloth, a sign panel, a canopy
 * (MapBuilder.finish: one per PropDef.sight box of each placed prop, and one per trim marked
 * `sight`). Never a solid: bullets, bodies, grenades and the camera pass it. Bots and spawns see
 * with CollisionWorld.sightLine; the client's crosshair target stops at it too.
 * @typedef {Object} SightBlocker
 * @property {Vec3Tuple} min
 * @property {Vec3Tuple} max
 * @property {number} prop   index into MapDef.props of the prop that draws it, or -1
 * @property {number} solid  index into MapDef.solids of the trim that draws it, or -1
 */
/**
 * @typedef {Object} PropInstance
 * @property {string} type     prop id
 * @property {number} x
 * @property {number} y        height of the prop origin (its bottom)
 * @property {number} z
 * @property {number} yaw      radians; a multiple of PI/2 unless PropDef.anyYaw
 * @property {string} variant  one of PropDef.variants
 * @property {string} text     lettering for sign-like props ('' if none)
 * @property {number} seed     uint32 for deterministic visual variation
 */
/**
 * A static decal. In-plane basis: v ("height", the up direction of lettering) is +Y
 * for the four wall normals and -Z (north) for normals +Y / -Y; u ("width") =
 * cross(v, normal), so text reads left to right when seen from the side the normal
 * points to (floor decal: u = +X; wall facing +Z: u = +X; wall facing +X: u = -Z).
 * `rot` turns the (u, v) frame counter-clockwise about the normal, seen from that side.
 * `arrow` points along +u; `tyre_marks`, `road_line` and `road_dash` run along u.
 * @typedef {Object} Decal
 * @property {string} kind     one of DECAL_KINDS
 * @property {Vec3Tuple} pos   centre, on the surface
 * @property {Vec3Tuple} normal axis-aligned unit normal of the surface it lies on
 * @property {[number, number]} size  [width along u, height along v] metres
 * @property {number} rot      radians about the normal (the builder takes degrees)
 * @property {number} color    sRGB 0xRRGGBB, or -1 for the kind's default
 * @property {string} text     for stencil_text / poster ('' otherwise)
 * @property {number} opacity  0..1
 * @property {number} seed     uint32
 */
/**
 * @typedef {Object} LightDef
 * @property {'point'|'spot'} kind
 * @property {Vec3Tuple} pos
 * @property {number} color      sRGB 0xRRGGBB
 * @property {number} intensity  three.js light intensity (candela, physically based units)
 * @property {number} range      metres (light distance cutoff)
 * @property {Vec3Tuple} dir     spot direction, unit (point lights: [0,-1,0])
 * @property {number} angle      spot cone half-angle (rad)
 * @property {number} flicker    0 steady .. 1 strong flicker
 * @property {'none'|'bulb'|'tube'|'flood'|'lantern'|'fire'} fixture  visible fitting the environment builds at pos
 *   (a tube runs along world X, or along Z when |dir.z| > |dir.x|)
 */
/**
 * @typedef {Object} Spawn
 * @property {number} x
 * @property {number} y   feet height
 * @property {number} z
 * @property {number} yaw radians
 */
/**
 * @typedef {Object} Zone  named area for callouts and the minimap
 * @property {string} id
 * @property {string} name  shown in the HUD, e.g. 'WAREHOUSE'
 * @property {Vec2Tuple} min [x, z]
 * @property {Vec2Tuple} max [x, z]
 */
/**
 * @typedef {Object} Site  the map's objective area: Demolition's plant site and Stronghold's hold
 *   (6.10, 6.11). A named rectangle like a zone, and the one area the mode rules talk about.
 * @property {string} id
 * @property {string} name  shown in the HUD, e.g. 'THE CROSSING'
 * @property {Vec2Tuple} min [x, z]
 * @property {Vec2Tuple} max [x, z]
 */
/**
 * @typedef {Object} Opening  a door or window cut into a wall (visual trim hint)
 * @property {'door'|'window'} kind
 * @property {'x'|'z'} axis     axis the wall runs along
 * @property {number} x         centre of the hole
 * @property {number} y         centre height of the hole
 * @property {number} z
 * @property {number} width     along `axis`
 * @property {number} height
 * @property {number} thickness wall thickness
 * @property {string} surface   wall surface id
 * @property {string} frame     frame surface id ('' = no frame)
 * @property {boolean} [clip]   hole filled with a player clip (shots pass, players do not); drawn barred
 */
/**
 * @typedef {Object} RampVisual  smooth wedge drawn instead of the hidden collision steps
 * @property {Vec3Tuple} min
 * @property {Vec3Tuple} max
 * @property {'+x'|'-x'|'+z'|'-z'} dir  uphill direction (rises from min.y to max.y)
 * @property {string} surface
 * @property {number} tint      resolved sRGB colour
 */
/**
 * @typedef {Object} Cable  hanging wire between two points (visual only)
 * @property {Vec3Tuple} a
 * @property {Vec3Tuple} b
 * @property {number} sag        metres at mid span
 * @property {number} thickness  metres
 */
/**
 * Visual cylinder. Not collision: the client meshes it into the surface batch.
 * `omit` radians, centred on world down, are left open (0 = a full tube).
 * @typedef {Object} Round
 * @property {Vec3Tuple} a       one end of the axis
 * @property {Vec3Tuple} b       the other end
 * @property {number} radius
 * @property {string} surface    surface id
 * @property {number} tint       resolved sRGB colour
 * @property {number} segs       quads around the visible arc, 4..24
 * @property {boolean} caps
 * @property {number} omit       radians centred on world down
 */
/**
 * @typedef {Object} CameraShot  one key of the menu / loading cinematic path
 * @property {Vec3Tuple} pos
 * @property {Vec3Tuple} look
 */
/**
 * @typedef {Object} LightingPreset
 * @property {string} timeOfDay      label, e.g. 'golden hour'
 * @property {Vec3Tuple} sunDir      unit vector pointing from the ground TOWARD the sun
 * @property {number} sunColor       sRGB 0xRRGGBB
 * @property {number} sunIntensity   DirectionalLight intensity
 * @property {number} skyTurbidity   three Sky addon
 * @property {number} skyRayleigh
 * @property {number} skyMie         mieCoefficient
 * @property {number} skyMieG        mieDirectionalG
 * @property {{irradiance:number, median:number, rgb:[number,number,number]}} [skyMeasured]  baked lighting-sky measurement (sky.js apply skips measureSkyIrradiance when present)
 * @property {number} skyClouds      cloud cover of the visible sky, 0..1 (the Sky addon's cloudCoverage; 0 = clear)
 * @property {number} ambientIntensity  image-based lighting multiplier
 * @property {number} interiorAmbient  0..1 extra ambient the baker adds under roofs (0 = none)
 * @property {{color: number, intensity: number}} groundBounce  warm light off the ground and sunlit walls into the shade: a hemisphere light's ground half (sRGB colour; intensity 0 = none), occluded by the bake like the sky
 * @property {number} fogColor       sRGB 0xRRGGBB
 * @property {number} fogDensity     exponential fog density
 * @property {number} exposure       tone mapping exposure
 * @property {{temperature:number, tint:number, contrast:number, saturation:number, splitTone:number, vignette:number}} grade
 * @property {Vec2Tuple} windDir     unit horizontal [x, z]
 * @property {number} windStrength   0..1
 * @property {number} dust           0..1 airborne dust density
 * @property {'harbour'|'desert'|'range'|'graveyard'} ambience  audio ambience bed
 * @property {'harbour'|'desert'|'range'} backdrop  what the environment builds beyond the walls
 */
/**
 * @typedef {Object} MapDef
 * @property {string} id
 * @property {string} name
 * @property {string} blurb                 one-line description for the lobby
 * @property {{min:Vec3Tuple, max:Vec3Tuple}} bounds  playable volume
 * @property {Solid[]} solids               authored solids first, then prop solids
 * @property {number} worldSolidCount       solids[0 .. worldSolidCount-1] are authored
 * @property {SightBlocker[]} sightBlockers what hides without stopping anything (marked trims first, then props); not in the hash
 * @property {PropInstance[]} props
 * @property {Decal[]} decals
 * @property {LightDef[]} lights            at most MAP_MAX_LIGHTS
 * @property {{alpha:Spawn[], bravo:Spawn[], ffa:Spawn[]}} spawns
 * @property {Zone[]} zones
 * @property {Site[]} sites             the objective areas: at least one, the site's the map's (6.10, 6.11)
 * @property {Site[]} hardpoints        Stronghold's hills (6.11): 3-4 zones the active site rotates through; sites[0]/sites[1] are Demolition's two sites (6.10)
 * @property {LightingPreset} lighting
 * @property {{minX:number, minZ:number, maxX:number, maxZ:number}} minimap
 * @property {Opening[]} openings
 * @property {RampVisual[]} ramps
 * @property {Cable[]} cables
 * @property {Round[]} rounds          visual cylinders (MapBuilder.cylinder); not collision
 * @property {{y:number, min:Vec2Tuple, max:Vec2Tuple}|null} water  water plane (level y) or null
 * @property {CameraShot[]} cinematic       at least 2 shots
 * @property {number} hash                  uint32 of the collision data and spawns; the server sends it as MatchInfo.mapHash and the client refuses to play on a mismatch
 */
/**
 * @typedef {Object} MapMeta  registry entry (see shared/maps/index.js)
 * @property {string} id
 * @property {string} name
 * @property {string} blurb
 * @property {boolean} devOnly    not offered in the lobby unless nothing else is available
 * @property {boolean} available  its file loaded and built without error
 */

// ============================================================= simulation ===

/**
 * One tick of player input. Sent as [seq, buttons, yaw, pitch, slot, rt].
 * @typedef {Object} InputCmd
 * @property {number} seq      strictly increasing per client, starts at 1
 * @property {number} buttons  BUTTON.* bits
 * @property {number} yaw      radians, rounded to ANGLE_DECIMALS, wrapped to (-PI, PI]
 * @property {number} pitch    radians, rounded, clamped to +-PITCH_LIMIT
 * @property {0|1|2} slot      weapon slot the player wants active (2 = KNIFE_SLOT)
 * @property {number} rt       server time (integer ms) remote players were rendered at
 */
/**
 * The complete simulated state of one player. Field list and order are
 * defined by PLAYER_STATE_FIELDS in shared/playerState.js. Timers are seconds.
 * @typedef {Object} PlayerState
 * @property {number} id
 * @property {TeamId} team
 * @property {boolean} alive
 * @property {number} health          0..100, up to 150 with Titan Tonic; float during regen
 * @property {number} spawnProt       seconds of spawn protection left
 * @property {number} x               feet centre
 * @property {number} y
 * @property {number} z
 * @property {number} vx
 * @property {number} vy
 * @property {number} vz
 * @property {number} yaw             copied from the last cmd
 * @property {number} pitch
 * @property {boolean} onGround
 * @property {boolean} crouched       hull is at crouch height (true while sliding)
 * @property {number} crouchT         0 standing .. 1 crouched, smoothed (eye height, hit zones)
 * @property {number} lean            −1 left .. 1 right: blend progress after the wall clamp; leanAmount() of it is the eased offset (CONTRACT 5.2 rule 14)
 * @property {boolean} sprinting       sprint is active; a ground state: cleared on the tick the player leaves the ground
 * @property {boolean} tacSprinting    tactical sprint is active (sprinting, or airborne out of one)
 * @property {number} stamina         0..1 sprint pool (CONTRACT 5.2 rule 13), full = 1
 * @property {number} staminaDelay    seconds until the pool starts to refill (STAMINA_DELAY after any spend)
 * @property {boolean} winded          spent to 0; no sprint or tactical sprint until stamina is back to STAMINA_RESUME
 * @property {boolean} sliding
 * @property {number} slideTimer      seconds left in the slide
 * @property {number} slideCooldown   seconds until another slide may start
 * @property {number} slideDirX       unit XZ slide direction
 * @property {number} slideDirZ
 * @property {number} mantleTimer     seconds left in a mantle (0 = not mantling)
 * @property {number} mantleTotal     length of the current mantle, seconds
 * @property {number} mantleX0        feet position where the mantle started
 * @property {number} mantleY0
 * @property {number} mantleZ0
 * @property {number} mantleX1        feet position on the ledge where it ends
 * @property {number} mantleY1
 * @property {number} mantleZ1
 * @property {number} fallPeakY       highest y since last on ground (fall damage)
 * @property {number} airTime         seconds airborne; kept through the landing tick, 0 from the next grounded tick
 * @property {number} stepDist        metres walked since the last footstep
 * @property {number} groundSurface   surface index under the feet, -1 airborne
 * @property {number} prevButtons     buttons of the previous cmd (edge detection)
 * @property {number} lastSeq         seq of the last cmd applied
 * @property {[WeaponId, WeaponId]} weapons  slot 0 primary, 1 sidearm or Overkill primary while standing
 * @property {'flash'|'smoke'} tactical
 * @property {0|1|2} slot             active gun slot or KNIFE_SLOT (2)
 * @property {-1|0|1|2} nextSlot      slot being switched to while holstering, else -1
 * @property {number} switchTimer     seconds left of the holster (nextSlot >= 0) or draw (nextSlot < 0)
 * @property {[number, number]} ammo      rounds in the magazine per gun slot
 * @property {[number, number]} reserve   reserve rounds per gun slot
 * @property {number} fireCooldown    seconds until the next shot is allowed, counted down at the START of each tick (may dip to -DT to keep the average rate exact)
 * @property {number} fireBuffer      seconds a buffered trigger press stays valid (any fire mode; frozen during sprint-out and SHELL_END)
 * @property {number} sprintOutTimer  seconds until firing is allowed after sprinting
 * @property {number} adsProgress     0 hip .. 1 aimed
 * @property {boolean} aiming         ADS was wanted on the last tick (adsProgress is moving toward 1); pairs adsIn / adsOut
 * @property {number} bloom           radians of accumulated spread: grows per shot, holds while burstTimer > 0, then decays
 * @property {number} burstShots      shots in the current burst (recoil pattern index)
 * @property {number} burstTimer      seconds until burstShots resets
 * @property {number} cycleTimer      seconds left of cycleDelay + cycleTime (bolt / pump)
 * @property {number} reloadPhase     RELOAD.*
 * @property {number} reloadTimer     seconds ELAPSED in the current reload phase
 * @property {boolean} reloadEmpty    the reload started with an empty magazine
 * @property {boolean} reloadInserted ammo already added in this phase / shell cycle
 * @property {number} lethalCount
 * @property {number} tacticalCount
 * @property {number} equipPhase      EQUIP_PHASE.*
 * @property {number} equipKind       EQUIP_KIND.* being cooked / thrown
 * @property {number} equipTimer      seconds ELAPSED in the current equip phase
 * @property {number} cookTimer       seconds the frag has been cooking
 * @property {number} meleeTimer      seconds left of the melee cooldown (swing in progress while > cooldown - swingTime of meleeKind)
 * @property {number} meleeKind       MELEE_KIND.* of the running (or last) melee: QUICK (V), SLASH (fire) or STAB (ADS) with the knife
 * @property {number} meleeBuffer     a melee press remembered during the cooldown, after the strike (5.3 rule 3): 0 none, else MELEE_KIND.* + 1
 * @property {boolean} downed         prone with slot 1; only the server drops, revives or finishes
 * @property {number} perks           server-issued PERK_BIT mask, zero outside Graveyard
 * @property {boolean} crouchDown     9.9 hitbox-sync: the crouch began from a run (movement.js), latched while crouchT > 0 (PFLAG.CROUCH_DOWN)
 */
/**
 * @typedef {Object} ShotAction  one trigger pull (all pellets)
 * @property {WeaponId} weapon
 * @property {number} weaponIndex
 * @property {number} seq         cmd seq that fired
 * @property {number} seed        shotSeed(playerId, seq)
 * @property {number} ox          eye position at the shot
 * @property {number} oy
 * @property {number} oz
 * @property {number} yaw         cmd aim
 * @property {number} pitch
 * @property {number} spread      cone half-angle used for every pellet (rad)
 * @property {number} pellets
 * @property {number} burstIndex  burstShots before this shot
 * @property {number} subTick     seconds (0 .. DT) the weapon had already been ready before this tick: -fireCooldown at the moment of firing. Presenting the shot DT - subTick late puts a burst on the exact fireInterval grid.
 */
/**
 * @typedef {Object} ThrowAction
 * @property {EquipmentId} kind
 * @property {number} ox          launch point: throwOrigin(eye, yaw) clamped into the thrower's own hull (the eye itself for a frag cooked to the end)
 * @property {number} oy
 * @property {number} oz
 * @property {number} vx
 * @property {number} vy
 * @property {number} vz
 * @property {number} fuse  seconds left (frag: fuse minus cook time; <= 0 means it detonates in the hand)
 */
/**
 * Discrete actions produced by ONE stepPlayer call. Reset with resetSimOut
 * before each call. At most one shot / throw per tick.
 * @typedef {Object} SimOut
 * @property {boolean} jumped
 * @property {boolean} landed          airborne -> grounded this tick (never set by a ground snap down stairs)
 * @property {number} landSpeed       downward speed at touchdown (m/s)
 * @property {number} fallDamage      damage the server must apply (0 = none)
 * @property {boolean} slideStart
 * @property {boolean} slideEnd
 * @property {boolean} footstep
 * @property {number} footstepSurface surface index
 * @property {number} footstepKind    STEP_KIND.*
 * @property {number} stepY           signed metres the feet were snapped this tick without leaving the ground: + step-up, - step-down (camera smoothing)
 * @property {boolean} fired
 * @property {ShotAction} shot        valid when fired
 * @property {boolean} dryFire        FIRE press edge on an empty, idle weapon (hands free, not reloading)
 * @property {boolean} cycleStart     bolt / pump cycle begins this tick
 * @property {boolean} reloadStart
 * @property {boolean} reloadInsert   magazine ammo added, or one shell inserted
 * @property {boolean} reloadEnd      reload finished normally
 * @property {boolean} reloadCancel   reload aborted (switch, melee, throw, shell reload interrupted by fire)
 * @property {boolean} switchStart    holster began
 * @property {number} switchTo        slot being switched to (valid with switchStart)
 * @property {boolean} switchEnd      new weapon is up and ready
 * @property {boolean} adsIn          aiming began (state.aiming false -> true); always followed by exactly one adsOut
 * @property {boolean} adsOut         aiming ended (state.aiming true -> false), whatever adsProgress had reached
 * @property {boolean} meleeStart     swing began (which attack: state.meleeKind)
 * @property {boolean} meleeStrike    hit test moment (strikeDelay of state.meleeKind after the start)
 * @property {number} equipStart      EQUIP_KIND.* that began cooking / winding up this tick, else 0
 * @property {boolean} thrown
 * @property {ThrowAction} throwAction valid when thrown
 */
/**
 * @typedef {Object} MoveResult  written by CollisionWorld.moveBox
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {boolean} hitX       movement was blocked along X
 * @property {boolean} hitY       blocked along Y (floor or ceiling)
 * @property {boolean} hitZ
 * @property {boolean} onGround   standing on a solid after the move
 * @property {number} groundSolid index of the solid stood on, -1
 * @property {number} stepped     signed metres the box was snapped vertically by the step logic: + onto an obstacle, - down onto a lower surface (the snap only, not the ordinary fall of the same call)
 */
/**
 * @typedef {Object} RayHit  written by CollisionWorld.raycast
 * @property {number} t        distance along the ray
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} nx       axis-aligned unit normal of the face hit
 * @property {number} ny
 * @property {number} nz
 * @property {number} solid    index into the world's solids
 * @property {number} surface  surface index
 */
/**
 * @typedef {Object} BulletImpact
 * @property {number} t
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} nx       normal of the face (pointing out of the solid)
 * @property {number} ny
 * @property {number} nz
 * @property {number} solid
 * @property {number} surface  surface index
 * @property {boolean} exit    false: entry hole; true: exit hole after a penetration
 * @property {number} mul      damage multiplier of the bullet AFTER this impact
 */
/**
 * @typedef {Object} BulletTrace  written by CollisionWorld.traceBullet
 * @property {number} count          number of valid entries in impacts
 * @property {BulletImpact[]} impacts preallocated, entry and exit records in order of t
 * @property {number} endT           distance at which the bullet stopped (== maxDist if it never did)
 * @property {boolean} stopped       true: it ended inside a solid; false: flew to maxDist
 */
/**
 * A grenade in flight as simulated by shared/sim/projectiles.js (server, client prediction, viewer).
 * @typedef {Object} SimProjectile
 * @property {number} id        unique per match (negative for a not yet confirmed client prediction)
 * @property {EquipmentId} kind
 * @property {number} kindIndex equipment wire index
 * @property {number} owner     thrower player id
 * @property {number} x         centre
 * @property {number} y
 * @property {number} z
 * @property {number} vx
 * @property {number} vy
 * @property {number} vz
 * @property {number} fuse      seconds left
 * @property {boolean} resting  lying / rolling on a floor
 * @property {number} bounceCooldown seconds until the next bounce may be reported
 * @property {boolean} alive    false once it exploded or left the world
 */
/**
 * @typedef {Object} ProjectileStepOut  written by stepProjectile
 * @property {boolean} bounced  a bounce worth a sound happened this tick
 * @property {number} speed     speed before that impact (m/s)
 * @property {number} surface   surface index hit
 * @property {number} x         bounce contact point
 * @property {number} y
 * @property {number} z
 * @property {boolean} exploded the fuse ran out this tick (the explosion centre is the projectile's x, y, z)
 * @property {boolean} lost     it fell out of the world (no explosion)
 */
/**
 * @typedef {Object} PlayerHit  written by rayVsPlayer
 * @property {number} t
 * @property {number} zone  ZONE.*
 * @property {number} x
 * @property {number} y
 * @property {number} z
 */

// ============================================================== rooms/match ===

/**
 * @typedef {Object} RoomSettings
 * @property {string} mapId
 * @property {ModeId} mode
 * @property {number} scoreLimit     one of SCORE_LIMITS[mode]
 * @property {number} rounds         Demolition only (6.10): 5 or 11, the number of rounds in the match
 *                                    (its score limit is `ceil(rounds / 2)`)
 * @property {number} timeLimit      minutes, one of TIME_LIMITS
 * @property {number} botCount       0..MAX_BOTS bots wanted (capped so the room never exceeds MAX_PLAYERS)
 * @property {'recruit'|'regular'|'veteran'} botDifficulty
 * @property {boolean} isPublic      a public match: Quick Play seats players in its running match, and after a match each
 *                                   player moves on alone (no lobby, no BACK TO ROOM; CONTRACT 4.2)
 * @property {string} voiceLink      a host-pasted external voice link (a Meet/Discord/Jitsi URL the host made
 *                                   themselves): '' = none, https only, private rooms only (CONTRACT 4.2)
 */
/**
 * @typedef {Object} LobbyPlayer
 * @property {number} id        1..255, unique in the room
 * @property {string} name
 * @property {TeamId} team      0 in FFA
 * @property {boolean} isBot
 * @property {boolean} isHost
 * @property {Loadout} loadout
 * @property {number} ping      ms (0 for bots)
 * @property {boolean} loaded   in a running match and finished loading the map
 * @property {number} level     the player's level (0 for bots, 1 for a human without an account record)
 * @property {string} title     the equipped title's display name, '' = none
 * @property {string} card      the equipped player-card id, 'card_basic' by default
 * @property {string} camo      the equipped camo id, 'stock' by default
 * @property {boolean} supporter supported the game (the Supporter badge)
 * @property {boolean} guest    a human playing without an account
 * @property {boolean} ready    ready for the next match (said in the lobby); cleared when a match starts
 * @property {boolean} onSummary still on the summary of a match they played: not back in the room yet (private:
 *                              BACK TO ROOM; public: PLAY AGAIN). Never put into a match by anybody else
 * @property {boolean} spectator watching from outside the playing cap (Tier 2.6): team NONE, no body in the match
 */
/**
 * @typedef {Object} RoomState  full lobby state, re-sent on every change
 * @property {string} code      5 character room code
 * @property {number} hostId
 * @property {'lobby'|'match'} phase
 * @property {RoomSettings} settings
 * @property {LobbyPlayer[]} players  humans and bots, ascending id
 * @property {number} maxPlayers
 * @property {boolean} botsJoining  phase 'match' only (PROTOCOL 45): the match has bots whose nav
 *                                  grid is still warming up (they hold at spawn until it is ready);
 *                                  false in the lobby and once the grid is ready
 */
/**
 * @typedef {Object} ScoreRow
 * @property {number} id
 * @property {number} kills
 * @property {number} deaths
 * @property {number} assists
 * @property {number} score
 * @property {number} ping    ms
 * @property {number} streak  current kill streak
 */
/**
 * @typedef {Object} SweepInfo  an active Recon Sweep
 * @property {TeamId} team  team that sees enemies (0 in FFA)
 * @property {number} id    player who earned it (the only viewer in FFA)
 * @property {number} until server ms
 */
/** @typedef {'shambler'|'sprinter'|'bloater'|'phantom'|'screamer'|'undertaker'} ZombieKind */
/** @typedef {'vending_perks'|'vending_arsenal'|'vending_utility'|'vending_nuke'} MachineId */
/** @typedef {'uv_light'|'overkill'|'titan_tonic'|'overclock'|'phantom_soda'|'hellfire'|'cryo_surge'|'hydra'|'ammo'|'mystery_crate'|'tactical_nuke'} VendingItemId */
/** @typedef {{t:'vendingBuy', matchId:number, requestId:number, machineId:MachineId, itemId:VendingItemId}} VendingBuyMsg */
/** @typedef {{t:'vendingResult', matchId:number, requestId:number, code:'ok'|'state'|'range'|'funds'|'owned'|'busy'|'invalid'|'stale', granted:string, scrap:number}} VendingResultMsg */
/** @typedef {{id:number, zombieKind:ZombieKind, x:number, y:number, z:number, yaw:number, hp:number, flags:number, actionUntil:number}} ZombieView */
/** @typedef {{id:number, perks:number, scrap:number, kills:number, headshots:number, revives:number}} SurvivorRow */
/** @typedef {{id:number, x:number, y:number, z:number, until:number}} SporeView */
/** @typedef {{id:number, owner:number, x:number, y:number, z:number}} RocketView */
/** @typedef {{id:number, tick:number, code:number, entity:number, by:number, x:number, y:number, z:number, value:number}} ZombieCue */
/** @typedef {{wave:number, intermissionMs:number, remaining:number, nukeAt:number, bossHp:number, bossMaxHp:number}} WaveInfo */
/**
 * @typedef {Object} ZombiesState
 * @property {WaveInfo} waveInfo
 * @property {number} viewId  survivor whose viewpoint determines relevance, 0 if none
 * @property {SurvivorRow[]} survivors
 * @property {ZombieView[]} enemies
 * @property {SporeView[]} clouds
 * @property {RocketView[]} rockets
 * @property {ZombieCue[]} cues
 */
/** @typedef {{waveReached:number, survivalMs:number, eliminated:number, revives:number, survivors:SurvivorRow[]}} SurvivalResult */
/**
 * @typedef {Object} MatchInfo  sent with matchStart (also to a mid-match joiner)
 * @property {number} matchId
 * @property {string} mapId
 * @property {number} mapHash      MapDef.hash of the server's map; the client compares it with its own build of the map
 * @property {ModeId} mode
 * @property {number} scoreLimit
 * @property {number} timeLimitMs
 * @property {number} phase        PHASE.*
 * @property {number} phaseEndsAt  server ms the current phase ends (0 = open ended)
 * @property {number} serverTime   server ms when the message was built
 * @property {number} tick
 * @property {[number, number]} teamScores  [ALPHA, BRAVO]
 * @property {ScoreRow[]} scores
 * @property {SweepInfo[]} sweeps
 * @property {Array<{id:number, x:number, y:number, z:number}>} ammoDrops  ammo boxes on the ground when the message is sent; empty outside the modes that drop them (6.4a)
 * @property {boolean} guided      a newcomer's guided first match (6.1): recruit bots, nobody else seated; the client hides the room code and its Debrief says the ready line
 * @property {number} bounty      MOST WANTED: who holds the bounty when the message is built, 0 = nobody (6.4 "Bounty")
 * @property {BombInfo|null} bomb  Demolition (6.10): the bomb's state when the message is built; null in every other mode
 * @property {SiteInfo|null} site  Stronghold (6.11): the active hill and its next when the message is built; null in every other mode
 * @property {WaveInfo|null} zombies  public header only, never unfiltered actors
 */
/**
 * @typedef {Object} SiteInfo  Stronghold's rotating hill (6.11), on MatchInfo for a joiner; the `sitechange` event keeps it current
 * @property {string} id         the active hardpoint's zone id
 * @property {string} name       the active hardpoint's display name
 * @property {Vec2Tuple} min     the active hill's rectangle [x, z]
 * @property {Vec2Tuple} max
 * @property {number} index      the active hill's index in MapDef.hardpoints (its letter is 'ABCD'[index])
 * @property {string} nextId     the hill it rotates to next
 * @property {string} nextName
 * @property {Vec2Tuple} nextMin the next hill's rectangle [x, z]
 * @property {Vec2Tuple} nextMax
 * @property {number} nextIndex  the next hill's index in MapDef.hardpoints
 * @property {number} rotatesAt  server ms the active hill stops scoring and the next takes over (0 before the match goes live)
 * @property {boolean} inRelocation  true in the last HARDPOINT_WARN_MS before the switch: the old hill still scores
 * @property {TeamId} holder        0 when empty or contested
 * @property {boolean} contested    both teams standing inside on this floor
 */
/**
 * @typedef {Object} BombInfo  the bomb's server state, every tick in Demolition (6.10)
 * @property {string} state        idle | carried | dropped | planted | defused | exploded
 * @property {number} carrierId    the carrying attacker, 0 = none
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} plantMs      plant progress (pauses outside the site)
 * @property {number} plantMaxMs   PLANT_MS
 * @property {number} defuseMs     defuse progress (belongs to defuseBy)
 * @property {number} defuseMaxMs  effective defuse time: DEFUSE_KIT_MS when the defuser has the kit, else DEFUSE_MS
 * @property {number} defuseBy     the defender defusing, 0 = none
 * @property {number} defuseKitMs  the defuser's effective defuse time (the same kit-aware value as defuseMaxMs)
 * @property {number} endsAt       server ms the planted bomb detonates, 0 = not planted
 */
/**
 * @typedef {Object} ResultRow  final scoreboard row (self-contained: survives players leaving)
 * @property {number} id
 * @property {string} name
 * @property {TeamId} team
 * @property {boolean} isBot
 * @property {number} kills
 * @property {number} deaths
 * @property {number} assists
 * @property {number} score
 * @property {number} headshots
 * @property {number} bestStreak
 * @property {number} shots     trigger pulls of the match (the server's count: a shotgun blast is one, the knife none)
 * @property {number} hits      of those, the shots that damaged anyone (accuracy = hits / shots; the Match report)
 * @property {number} damage       health the player removed from other players (a hit counts what the victim had at most)
 * @property {number} damageTaken  health the player lost, to anyone or anything (a fall, its own grenade)
 * @property {number} aliveMs      ms the player was alive in the live phase (never the pre-round)
 * @property {WeaponStat[]} weapons  one per weapon used (a gun, `knife`, `frag`), most kills first, then the most damage
 * @property {Record<string, number>} medals  medal and streak step ids the player earned (MEDALS, STREAKS), each with its count; none = {}
 */
/**
 * @typedef {Object} WeaponStat  one weapon of a ResultRow (the server's own count, PROTOCOL 16)
 * @property {string} id         a CAUSE_IDS id: a weapon id, `knife`, `frag` or `prop` (a prop that went up)
 * @property {number} kills
 * @property {number} shots      trigger pulls (a shotgun shell is one; the knife and the frag none)
 * @property {number} hits       of those, the shots that damaged anyone (one however many pellets landed)
 * @property {number} headshots  kills by a headshot
 * @property {number} damage     health it removed from other players
 */
/**
 * @typedef {Object} MatchResult
 * @property {number} matchId
 * @property {ModeId} mode
 * @property {string} mapId
 * @property {'score'|'time'|'forfeit'|'wipe'} reason
 * @property {boolean} draw
 * @property {TeamId} winnerTeam   0 in FFA or on a draw
 * @property {number} winnerId     FFA winner id, else 0
 * @property {[number, number]} teamScores
 * @property {ResultRow[]} rows    sorted by score descending
 * @property {number} mvpId        highest score (0 if nobody scored)
 * @property {number} durationMs
 * @property {SurvivalResult|null} zombies  final co-op totals, null in PvP
 */

// =============================================================== snapshot ===

/**
 * What everyone else sees of a player. Wire: [id, flags, x, y, z, yaw, pitch, weapon, health]
 * with positions in cm and angles in mrad.
 * @typedef {Object} PublicPlayerState
 * @property {number} id
 * @property {number} flags   PFLAG.* bits: alive, crouched, sprinting, sliding, ads, reloading, firing, onGround, spawnProt, switching, equip, melee, stab
 * @property {number} x       feet centre
 * @property {number} y
 * @property {number} z
 * @property {number} yaw
 * @property {number} pitch
 * @property {number} weapon  wire index of what is in the hands: a gun's WeaponDef.index, or KNIFE_WIRE_INDEX (heldWeaponFromWire)
 * @property {number} health  integer 0..150
 * @property {number} lean    −1 left .. 1 right, quantised to 1/100 on the wire (0 for a row without it)
 */
/**
 * @typedef {Object} ProjectileState  a grenade in flight
 * @property {number} id     unique per match
 * @property {number} kind   equipment wire index
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} owner  thrower player id
 */
/**
 * @typedef {Object} SmokeState  an active smoke cloud
 * @property {number} id     the projId that created it
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} radius full radius in metres
 * @property {number} until  server ms when it is gone (started at until - duration)
 */
/** @typedef {{id:number, by:number, bleedEndsAt:number, reviveBy:number, reviveMs:number, blocked:boolean}} ReviveChannel */
/**
 * Decoded snapshot.
 * @typedef {Object} Snapshot
 * @property {number} tick
 * @property {number} time        server ms of this tick
 * @property {number} ack         last cmd seq applied for the recipient
 * @property {number} phase       PHASE.*
 * @property {number} timeLeft    ms left in the current phase (0 = open ended)
 * @property {[number, number]} teamScores
 * @property {number} round        the round in play (6.8); 0 in a mode that is not played in rounds
 * @property {PlayerState|null} self  the recipient's full state after `ack` (null until it has an entity)
 * @property {PublicPlayerState[]} players  every OTHER player that has an entity (alive or dead)
 * @property {ProjectileState[]} projectiles
 * @property {SmokeState[]} smokes
 * @property {GameEvent[]} events  everything that happened since the previous snapshot, in order
 * @property {ScoreRow[]|null} scores  present only when the scoreboard changed (and once a second for pings)
 * @property {BombInfo|null} bomb      Demolition (6.10): the bomb's state this tick; null in other modes
 * @property {ReviveChannel[]} revives  own team only, empty when nobody is down
 * @property {{holder:TeamId, contested:boolean}|null} control  Stronghold only
 * @property {ZombiesState|null} zombies  per-recipient, null outside Graveyard
 */

// ================================================================= events ===
// Authoritative events carried in snapshots. `type` is the discriminator.
// Every event also carries an EventStamp: the server stamps `tick` in
// Match.emit, the wire carries it as an age relative to the snapshot, and
// unpackEvent restores `tick` and `time`.

/**
 * @typedef {Object} EventStamp
 * @property {number} tick  server tick the event happened on
 * @property {number} time  server ms of that tick (filled by unpackEvent; the server may leave it unset)
 */

/**
 * A weapon fired. `ends` holds one record per pellet: x, y, z of where the
 * pellet stopped (metres) followed by its HIT_KIND.
 * @typedef {Object} FireEvent
 * @property {'fire'} type
 * @property {number} id     shooter
 * @property {number} w      weapon wire index
 * @property {number} seq    cmd seq (lets the shooter match its prediction)
 * @property {number} ox     eye origin
 * @property {number} oy
 * @property {number} oz
 * @property {number[]} ends flat [x, y, z, kind] * pellets
 */
/**
 * @typedef {Object} HitEvent
 * @property {'hit'} type
 * @property {number} victim
 * @property {number} attacker  0 for fall / world damage
 * @property {number} dmg       integer damage applied (summed over the pellets of one shot)
 * @property {number} zone      ZONE.* of the most damaging pellet (ZONE.NONE for explosions, falls)
 * @property {number} x         hit point
 * @property {number} y
 * @property {number} z
 * @property {number} hp        victim health after the hit (integer)
 * @property {boolean} fatal
 * @property {number} cause     index into CAUSE_IDS
 * @property {number} sx        source position (attacker eye or explosion centre)
 * @property {number} sy
 * @property {number} sz
 * @property {boolean} absorbed  spawn protection absorbed the whole hit (dmg 0, fatal false)
 * @property {number} nominal   damage before penetration / blast-exposure mitigation (`dmg` where none applies)
 */
/**
 * @typedef {Object} KillEvent
 * @property {'kill'} type
 * @property {number} killer    0 for fall / world; equals victim for suicide
 * @property {number} victim
 * @property {number} cause     index into CAUSE_IDS
 * @property {boolean} headshot
 * @property {number[]} assists player ids
 * @property {number} dist      metres between killer and victim
 * @property {number} medals    MEDAL.* bits earned by the killer
 * @property {number} streak    killer's streak after this kill
 * @property {number} score     points awarded to the killer (kill + bonuses)
 * @property {number} killerHp  killer health at that moment
 * @property {number} x         victim feet position at death
 * @property {number} y
 * @property {number} z
 * @property {number} dx        unit horizontal direction of the killing force
 * @property {number} dz
 */
/**
 * @typedef {Object} SpawnEvent
 * @property {'spawn'} type
 * @property {number} id
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} yaw
 * @property {number} w0   primary wire index
 * @property {number} w1   secondary wire index
 * @property {number} tac  tactical equipment wire index
 */
/**
 * A grenade left a hand. Carries the full launch state so a client can show or
 * simulate the flight (shared/sim/projectiles.js) without waiting for snapshots.
 * @typedef {Object} ThrowEvent
 * @property {'throw'} type
 * @property {number} id      thrower
 * @property {number} kind    equipment wire index
 * @property {number} projId
 * @property {number} x       launch position
 * @property {number} y
 * @property {number} z
 * @property {number} vx      launch velocity (m/s)
 * @property {number} vy
 * @property {number} vz
 * @property {number} fuse    seconds left at launch
 */
/**
 * A grenade went off. For smoke this is the pop; the cloud itself is in Snapshot.smokes.
 * @typedef {Object} ExplodeEvent
 * @property {'explode'} type
 * @property {number} kind    equipment wire index
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} owner
 * @property {number} projId
 */
/**
 * @typedef {Object} MeleeEvent
 * @property {'melee'} type
 * @property {number} id
 * @property {number} hit      HIT_KIND.*
 * @property {number} x        strike point (end of the attack's reach on a miss)
 * @property {number} y
 * @property {number} z
 * @property {number} surface  surface index for a world hit, else -1
 * @property {number} victim   player id for a player hit, else 0
 * @property {boolean} kill    the hit is fatal (the `hit` / `kill` events that follow say so too)
 * @property {number} kind     MELEE_KIND.* of the attack: QUICK, SLASH or STAB
 */
/**
 * @typedef {Object} ReloadEvent
 * @property {'reload'} type
 * @property {number} id
 * @property {number} w      weapon wire index
 * @property {boolean} empty
 * @property {number} shells how many shells a shell gun's reload will seat (0 for a magazine gun)
 */
/**
 * @typedef {Object} AnnounceEvent
 * @property {'announce'} type
 * @property {number} code  ANNOUNCE.*
 * @property {number} team  subject team or 0
 * @property {number} id    subject player or 0
 */
/**
 * A kill streak milestone (every SWEEP_EVERY_KILLS kills grants a Recon Sweep).
 * @typedef {Object} StreakEvent
 * @property {'streak'} type
 * @property {number} id
 * @property {number} count
 * @property {number} team
 * @property {number} sweepUntil  server ms the sweep lasts until, 0 if this milestone grants none
 */
/**
 * @typedef {Object} BounceEvent  a grenade bounced
 * @property {'bounce'} type
 * @property {number} projId
 * @property {number} kind
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} speed    impact speed m/s
 * @property {number} surface  surface index
 */
/**
 * Gun Game moved a player one rung. `up` is a promotion; false is a demotion. **Gun Game is gone with the mode (6.4): the event is never sent.**
 * The victim of a demotion is already dead: the lower weapon is equipped on respawn.
 * @typedef {Object} RungEvent
 * @property {'rung'} type
 * @property {number} id
 * @property {number} rung  1-based ladder rung after the change
 * @property {boolean} up
 */
/**
 * The bomb was handed to an attacker: the round's carrier.
 * @typedef {Object} BombCarryEvent
 * @property {'bombcarry'} type
 * @property {number} by    the attacker who carries the bomb
 */
/**
 * The bomb lay on the ground where its carrier fell.
 * @typedef {Object} BombDropEvent
 * @property {'bombdrop'} type
 * @property {number} x @property {number} y @property {number} z
 */
/**
 * An attacker took the bomb off the ground.
 * @typedef {Object} BombPickupEvent
 * @property {'bombpickup'} type
 * @property {number} by    the attacker who took it
 */
/**
 * The plant began: the carrier is in the site.
 * @typedef {Object} BombPlantEvent
 * @property {'bombplant'} type
 * @property {number} by    the carrier
 */
/**
 * The bomb is planted and its own clock has started.
 * @typedef {Object} BombPlantedEvent
 * @property {'bombplanted'} type
 * @property {number} by    the carrier who planted it
 * @property {number} x @property {number} y @property {number} z   where it lies
 * @property {number} endsAt  server ms: when it detonates
 */
/**
 * A defender began to defuse.
 * @typedef {Object} BombDefuseEvent
 * @property {'bombdefuse'} type
 * @property {number} by    the defender
 */
/**
 * The bomb is defused.
 * @typedef {Object} BombDefusedEvent
 * @property {'bombdefused'} type
 * @property {number} by    the defender who defused it
 */
/**
 * The bomb detonated.
 * @typedef {Object} BombExplodeEvent
 * @property {'bombexplode'} type
 * @property {number} x @property {number} y @property {number} z
 */
/**
 * Ammo dropped where a player was killed by another.
 * @typedef {Object} AmmoEvent
 * @property {'ammo'} type
 * @property {number} id
 * @property {number} x
 * @property {number} y
 * @property {number} z
 */
/**
 * Somebody took an ammo box: one magazine of reserve for the gun in its hands.
 * @typedef {Object} AmmoTakeEvent
 * @property {'ammotake'} type
 * @property {number} id
 * @property {number} by    the player who took it
 * @property {number} slot  the gun slot topped up (0 or 1)
 * @property {number} rounds  reserve rounds added
 */
/**
 * An ammo box expired, or went when the cap made room for a newer one.
 * @typedef {Object} AmmoEndEvent
 * @property {'ammoend'} type
 * @property {number} id
 */
/**
 * MOST WANTED (6.4 "Bounty"): who holds the bounty changed. One holder at a time: the highest life streak of at
 * least BOUNTY.STREAK, the earliest to reach it on a tie. `prev`'s bounty ended: `by` eliminated it and was paid
 * `score` (SCORE.BOUNTY), or `by` is 0 (it died with nobody credited, left, was overtaken, or the match ended).
 * @typedef {Object} BountyEvent
 * @property {'bounty'} type
 * @property {number} id     the holder now, 0 = nobody
 * @property {number} prev   the holder before, 0 = nobody (a first holder)
 * @property {number} by     who ended prev's bounty by eliminating it (the kill's credit), 0 = nobody
 * @property {number} score  the bonus paid to `by` (0 when by is 0)
 */
/**
 * A prop went up (CONTRACT 6.4 "Destructible props"): the prop that burnt, where it burnt, and who
 * shot it there. Its solid no longer stops a bullet, and its blast is what it does to what is near it.
 * @typedef {Object} PropBlownEvent
 * @property {'propblown'} type
 * @property {number} prop  the map's prop index (MapDef.props)
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} by    the player whose shot blew it up (the last one to hit it), 0: nobody
 */
/**
 * Stronghold's hill is relocating (6.11): `site` is the hill scoring now (the old one while
 * `warn`), `next` the hill it moves to, both indices into MapDef.hardpoints; `rotatesAt` the
 * server ms of the switch. Fired twice per rotation: the warning HARDPOINT_WARN_MS out
 * (`warn` true) and the switch itself (`warn` false, `site` is the new hill).
 * @typedef {Object} SiteChangeEvent
 * @property {'sitechange'} type
 * @property {number} site       index into MapDef.hardpoints of the active hill
 * @property {number} next       index into MapDef.hardpoints of the next hill
 * @property {boolean} warn      true: the 10 s warning (the old hill still scores); false: the switch
 * @property {number} rotatesAt  server ms at which `next` becomes the scoring hill
 */
/**
 * Teammate revive (6.4, PROTOCOL 34): a player dropped to the knees by lethal body, limb or
 * blast damage. `bleedEndsAt` is server ms: when they bleed out (credited to `by`, the dropper;
 * a self-inflicted drop bleeds out as a suicide, `by` the victim's own id).
 * @typedef {Object} DownEvent
 * @property {'down'} type
 * @property {number} id
 * @property {number} by
 * @property {number} bleedEndsAt  server ms
 */
/**
 * Teammate revive (6.4, PROTOCOL 34): a downed player stood back up by a teammate's channel.
 * @typedef {Object} RevivedEvent
 * @property {'revived'} type
 * @property {number} id  the player revived
 * @property {number} by  the teammate who revived them
 */
/** @typedef {(FireEvent|HitEvent|KillEvent|SpawnEvent|ThrowEvent|ExplodeEvent|MeleeEvent|ReloadEvent|AnnounceEvent|StreakEvent|BounceEvent|RungEvent|DownEvent|RevivedEvent|AmmoEvent|AmmoTakeEvent|AmmoEndEvent|BountyEvent|PropBlownEvent|BombCarryEvent|BombDropEvent|BombPickupEvent|BombPlantEvent|BombPlantedEvent|BombDefuseEvent|BombDefusedEvent|BombExplodeEvent|SiteChangeEvent) & EventStamp} GameEvent */

// ================================================================= client ===

/**
 * Persisted user settings (localStorage key 'unkneel.settings.v1'; read once from 'breachline.settings.v1' when empty).
 * @typedef {Object} Settings
 * @property {string} callsign          '' until the player enters one
 * @property {Loadout} loadout
 * @property {number} sensitivity       0.1..10, default 1 (1 = 0.0022 rad per mouse count)
 * @property {number} adsSensitivity    0.2..2 multiplier while aiming, default 1
 * @property {boolean} invertY          default false
 * @property {number} touchSensitivity  0.2..4 multiplier for touch drag look, default 1
 * @property {number} touchButtonOpacity 0.2..1, default 0.72
 * @property {number} touchButtonSize   48..88 px, default 64
 * @property {number} gamepadSensitivity 0.2..4 multiplier for right-stick look, default 1
 * @property {number} gamepadDeadzoneMove 0..0.4 radial deadzone for the left stick, default 0.18
 * @property {number} gamepadDeadzoneLook 0..0.4 radial deadzone for the right stick, default 0.12
 * @property {number} fov               70..110 horizontal degrees at 16:9, default 103
 * @property {number} volMaster         0..1, default 0.8
 * @property {number} volEffects        0..1, default 1
 * @property {number} volAmbience       0..1 ambience (wind, machinery, room tone), default 0.7
 * @property {number} volMusic          0..1 music only: the menu and the match's (reactive, 9.11); the stings follow volEffects; default 0.35
 * @property {number} volUi             0..1, default 0.8
 * @property {boolean} muted            default false
 * @property {'auto'|'low'|'medium'|'high'|'ultra'} quality  default 'auto'
 * @property {0|60|30} fpsCap  0 = unlimited (default), 60 or 30 FPS cap to reduce heat and battery drain
 * @property {boolean} adsToggle        false = hold to aim (the default with a keyboard and mouse); true = press to stay aimed (the default on a touch device, 7.7)
 * @property {boolean} crouchToggle     false = hold to crouch (default)
 * @property {boolean} leanToggle       false = hold to lean (default); true = press to lean, the same key again comes back, the other key switches sides
 * @property {boolean} showFps          default true
 * @property {boolean} showPing         default true (online only; off: the HUD shows the ping only while it is slow)
 * @property {boolean} killcam          default true (a death replays from the killer's eyes, 7.5 "Killcam")
 * @property {'small'|'medium'|'large'} hudSize  how large the HUD is drawn (shared/hudSize.js), default 'medium'
 * @property {boolean} sprintToggle     true = tap sprint once and keep sprinting while moving forward (default)
 * @property {'off'|'subtle'|'strong'} enemyHighlight  edge glow on enemy soldiers, default 'subtle'
 * @property {'red'|'yellow'|'magenta'} enemyColor  colour of that glow (colour-blind options), default 'red'
 * @property {boolean} reducedFlashes  default false: steadies the weapon-light beam (no threat flicker); OS prefers-reduced-motion matches do the same
 * @property {'auto'|'dot'|'plus'|'plusdot'|'t'|'x'|'circle'|'circledot'|'chevron'|'brackets'} crosshairStyle  default 'auto' (the weapon's own)
 * @property {'white'|'green'|'yellow'|'cyan'|'pink'|'red'|`#${string}`} crosshairColor  default 'white'
 * @property {number} crosshairSize  1..20 arm length in px at HUD scale 1, default 9
 * @property {number} crosshairThickness  1..6, default 2
 * @property {number} crosshairGap  0..20 base gap, default 3
 * @property {boolean} crosshairOutline  default true
 * @property {number} crosshairOutlineOpacity  0..1 in steps of 0.05, default 0.7
 * @property {boolean} crosshairDot  centre dot, default false
 * @property {number} crosshairDotSize  1..8, default 2
 * @property {number} crosshairOpacity  0.1..1 in steps of 0.05, default 1
 * @property {boolean} crosshairDynamic  the gap grows with movement and fire, default true
 * @property {'white'|'green'|'yellow'|'cyan'|'pink'|'red'|`#${string}`} crosshairHitColor  colour on a hit, default 'white'
 * @property {number} scopeSurround  0..0.8 darkness of the veil around a scope lens, default 0.8
 * @property {'classic'|'steady'} aimFeel  how shots and the sniper scope are drawn (shared/aimFeel.js; display only), default 'steady'
 * @property {'heavy'} gunFeel  how the local player's own gun looks and sounds when it fires (shared/gunFeel.js; display and sound only): Heavy, the only feel (settings version 6)
 * @property {Record<string, string[]>} bindings  action -> up to two KeyboardEvent.code / 'Mouse0'..'Mouse4' / 'WheelUp' / 'WheelDown' (client/src/core/bindings.js)
 * @property {boolean} voice        team voice chat master toggle (client/src/voice/voiceChat.js), default false: the microphone opens only while this is on
 * @property {boolean} voiceOpenMic false = push-to-talk (the `voice` binding held), true = the mic stays live while voice is on, default false
 */
/** @typedef {'boot'|'menu'|'lobby'|'loading'|'preround'|'live'|'postmatch'|'disconnected'} AppState */
/**
 * Passed to every subsystem update.
 * @typedef {Object} FrameInfo
 * @property {number} now         performance.now() ms at the start of the frame
 * @property {number} dt          seconds since the previous frame, clamped to 0.1
 * @property {number} time        seconds since the app started
 * @property {number} frame       frame counter
 * @property {number} alpha       0..1 position inside the current fixed step (written by game)
 * @property {number} serverTime  estimated server ms now (written by game; 0 offline)
 * @property {number} renderTime  server ms remote entities are drawn at: serverTime - interpDelay, where interpDelay adapts between INTERP_DELAY_MS and INTERP_DELAY_MAX_MS (CONTRACT 7.5)
 * @property {number} scale       the world's time factor: 1, or less while the slow-motion beat bends it (written by game; the presentation steps take their time on it, the simulation never does)
 * @property {AppState} state
 */
/**
 * A remote player as rendered this frame (interpolated). Objects are reused
 * between frames: never keep a reference.
 * @typedef {Object} RemotePlayerView
 * @property {number} id
 * @property {string} name
 * @property {TeamId} team
 * @property {boolean} isBot
 * @property {boolean} enemy     relative to the local player (always true in FFA)
 * @property {boolean} alive     THE visibility flag for the soldier: false from the moment the kill event is drained until renderTime reaches the respawn (CONTRACT 7.5)
 * @property {number} x          feet centre
 * @property {number} y
 * @property {number} z
 * @property {number} vx         m/s, derived from the snapshots
 * @property {number} vy
 * @property {number} vz
 * @property {number} yaw
 * @property {number} pitch
 * @property {number} flags      PFLAG.* bits
 * @property {WeaponId|'knife'} weaponId what is in the hands ('knife' while the knife is out: heldWeaponFromWire)
 * @property {number} health
 * @property {number} lean       −1 left .. 1 right: interpolated between snapshots, held while coasting or starved, 0 in a fresh record
 * @property {number} [flagsAge] seconds the drawn moment is past the snapshot `flags` came from
 * @property {number} [flagsNext] the flags of the snapshot after it (= flags when there is none): with flagsAge, where the sim's stance ramp is (hitbox-sync)
 * @property {number} [poseAhead] hitbox-pose: the head's posture offset (shared/sim/posture.js), body frame, m: ahead
 * @property {number} [poseRight] ... right
 * @property {number} [poseUp] ... up
 * @property {boolean} [reviving] teammate revive (6.4): channelling a downed teammate this frame (interp derives it from SNAP_REVIVES for the own team, and from a downed same-team body in radius for an enemy: CRITIQUE 9.3)
 */
/**
 * The local camera / player as rendered this frame.
 * @typedef {Object} LocalView
 * @property {boolean} active      a local player entity exists
 * @property {boolean} alive
 * @property {boolean} firstPerson true while the camera is in the player's eyes
 * @property {number} x            eye position (render interpolated, error smoothed)
 * @property {number} y
 * @property {number} z
 * @property {number} yaw          view yaw including recoil
 * @property {number} pitch
 * @property {number} fov          current vertical FOV in degrees
 * @property {number} scopeFov     vertical FOV in degrees of the picture a scope lens shows (the aim FOV with the cosmetic kicks); equals fov unless a scopeOverlay gun is aiming
 * @property {number} speed        horizontal speed m/s
 * @property {number} adsProgress
 * @property {number} crouchT
 * @property {boolean} onGround
 * @property {boolean} sprinting
 * @property {boolean} sliding
 * @property {WeaponId|'knife'} weaponId what is in the hands: heldWeaponId of the predicted state ('knife' while the knife is out)
 * @property {number} health
 * @property {number} lean         render-interpolated sim lean (−1 left .. 1 right)
 */
/**
 * One pellet as traced on the client (prediction for local shots, re-traced
 * from the server end point for remote shots). Pooled: never keep a reference.
 * @typedef {Object} PelletTrace
 * @property {number} dx       unit direction
 * @property {number} dy
 * @property {number} dz
 * @property {number} ex       end point
 * @property {number} ey
 * @property {number} ez
 * @property {number} hit      HIT_KIND.* at the end point
 * @property {number} count    valid entries in impacts
 * @property {BulletImpact[]} impacts  world entry / exit impacts along the pellet
 */
/**
 * Payload of EV.LOCAL_FIRE and EV.REMOTE_FIRE.
 * @typedef {Object} ShotEvent
 * @property {boolean} local
 * @property {number} playerId
 * @property {WeaponId} weaponId
 * @property {number} seq
 * @property {number} burstIndex   0 for remote shots
 * @property {boolean} ads         shooter was aiming (local: adsProgress > 0.5; remote: PFLAG.ADS)
 * @property {number} delay        seconds (0 .. DT) audio should hold the shot back so bursts keep an even cadence (pass to ctx.audio.play as `delay`); visuals may ignore it
 * @property {number} ox           eye origin
 * @property {number} oy
 * @property {number} oz
 * @property {number} pelletCount
 * @property {PelletTrace[]} pellets  valid up to pelletCount
 */

/**
 * Parsed URL parameters (ctx.params; CONTRACT 11.1). Absent parameters are null / false / 0.
 * @typedef {Object} Params
 * @property {string|null} room      normalised room code from ?room= (cleared by core once that room was left)
 * @property {string|null} squad     normalised squad code from ?squad= (6.1: kept as this browser's squad at boot)
 * @property {boolean} autoplay
 * @property {string|null} map       a MAP_IDS id
 * @property {ModeId|null} mode
 * @property {number|null} bots      0..11
 * @property {boolean} botplay
 * @property {{x:number, y:number, z:number, yaw:number, pitch:number}|null} cam  free camera pose, angles already converted to RADIANS
 * @property {'low'|'medium'|'high'|'ultra'|null} quality
 * @property {boolean} mute
 * @property {boolean} nohud
 * @property {number|null} time      seconds; pins FrameInfo.time
 * @property {boolean} offline
 * @property {number} dummies        0 when absent
 * @property {boolean} moving       offline: the enemy dummies strafe about their spot (practice)
 * @property {boolean} hostile      offline: every dummy is an enemy (the Practice range), not alternating teams
 * @property {boolean} knife        offline: the knife targets close in front of the spawn (Training; CONTRACT 9.3 "Knife targets")
 * @property {boolean} classicSoldier the procedural soldier instead of the scan (?classicsoldier=1)
 * @property {boolean} debug
 * @property {boolean|null} touch      ?touch=1 enables touch controls; ?touch=0 disables; absent uses coarse-pointer detection
 * @property {string|null} devlogin  ?devlogin=<name>: sign in as a local test account (servers with dev sign-in only)
 * @property {boolean} spectate      ?spectate=1 joins the room as a spectator when supported
 */
/**
 * Render quality parameters (the `params` of EV.QUALITY_CHANGED; table in CONTRACT 9.4).
 * textureSize and aoBakeSamples only take effect at the next world load; all others apply live.
 * @typedef {Object} QualityParams
 * @property {number} pixelRatioMax
 * @property {number} shadowMapSize
 * @property {boolean} ao
 * @property {boolean} bloom
 * @property {'fxaa'|'smaa'} aa
 * @property {boolean} grain
 * @property {number} textureSize     512 or 1024
 * @property {number} anisotropy
 * @property {number} particleScale   multiplier on particle counts
 * @property {number} decalMax        bullet-hole pool size
 * @property {number} staticLights    live map lights
 * @property {number} dynamicLights   live flash lights
 * @property {number} aoBakeSamples   rays per vertex for the world AO bake
 */

// ============================================================ server / bots ===

/**
 * What a bot brain returns every tick. The server builds the InputCmd from it.
 * @typedef {Object} BotInput
 * @property {number} buttons  BUTTON.* bits
 * @property {number} yaw      radians, any real (the server wraps and rounds)
 * @property {number} pitch    radians (the server clamps and rounds)
 * @property {0|1|2} slot      2 = KNIFE_SLOT; anything else is 0 (cmdSlot)
 */
/**
 * @typedef {Object} BotBrain
 * @property {(dt: number) => BotInput} think      called exactly once per tick, also while dead
 * @property {(ev: GameEvent) => void} onEvent     every match event, in emission order
 * @property {() => void} dispose
 */
/**
 * @typedef {Object} BotPlayerView  one entity as seen through BotMatchApi.players()
 * @property {number} id
 * @property {TeamId} team
 * @property {boolean} alive
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} vx
 * @property {number} vy
 * @property {number} vz
 * @property {number} yaw
 * @property {number} pitch
 * @property {number} crouchT
 * @property {number} lean     −1 left .. 1 right (PlayerState.lean): zoneCenter(…, yaw, lean) is where its head and chest are
 * @property {number} health
 * @property {WeaponId|'knife'} weaponId what is in the hands: heldWeaponId ('knife' while the knife is out)
 * @property {boolean} protected  spawn protection is active: immune to every damage except fall / world, and bullets pass through
 * @property {boolean} firing     fired within FIRING_FLAG_MS
 * @property {boolean} newcomer   RISE: the human of a newcomer's guided match (MatchPlayer.newcomer), finished gently (6.6)
 * @property {boolean} wanted     MOST WANTED: it holds the bounty (6.4 "Bounty"); a bot fights it first when the choice is close (6.6)
 * @property {boolean} downed     teammate revive (6.4): prone, legs trailing, with the sidearm (PlayerState.downed); still alive, still engageable
 */
/**
 * @typedef {Object} HeardSound
 * @property {'gunfire'|'explosion'|'footstep'|'reload'|'bounce'} kind
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} sourceId  player id that made it (0 unknown)
 * @property {TeamId} team      team of the source
 * @property {number} time      server ms
 * @property {number} loudness  metres at which it can be heard
 */
/**
 * @typedef {Object} BotObjectiveView  the round's objective as seen through BotMatchApi.objective() (6.6): one reused object, never retain
 * @property {ModeId} mode
 * @property {string} state          the bomb's state (BOMB_STATE.*) in Demolition, '' in every other mode
 * @property {number} carrierId      the attacker carrying the bomb (0: none)
 * @property {number} x              the bomb's position (where it was dropped or planted; 0 when there is none)
 * @property {number} y
 * @property {number} z
 * @property {number} plantMs        plant progress, ms (0: not planting)
 * @property {number} defuseMs       defuse progress, ms (0: not defusing)
 * @property {number} defuseBy       the defender whose defuse is under way (0: none)
 * @property {number} endsAt         server ms at which the planted bomb detonates (0: not planted)
 * @property {number} attackers      TEAM.* attacking this round in Demolition (0: other modes)
 * @property {number} defenders      TEAM.* defending this round in Demolition (0: other modes)
 * @property {Site|null} site        the objective rect (6.6): the round's assigned site in Demolition (6.10), the ACTIVE hardpoint in Stronghold (6.11), null in Classic and Deathmatch
 * @property {Site|null} nextSite    Stronghold (6.11): the hill the active one rotates to; null in every other mode
 * @property {number} rotatesAt      Stronghold (6.11): server ms the active hill stops scoring (0 in every other mode)
 * @property {boolean} inRelocation  Stronghold (6.11): inside the 10 s warning before the switch
 */
/**
 * The only view of a match a bot brain may use (CONTRACT 6.6). Arrays returned
 * by players(), projectiles(), smokes(), heard() are reused: never retain them.
 * @typedef {Object} BotMatchApi
 * @property {import('./sim/world.js').CollisionWorld} world
 * @property {MapDef} mapDef
 * @property {ModeId} mode
 * @property {() => number} time            server ms
 * @property {() => number} tick
 * @property {() => number} phase           PHASE.*
 * @property {(id: number) => PlayerState} self   the bot's OWN full state, read-only
 * @property {() => BotPlayerView[]} players
 * @property {(idA: number, idB: number) => boolean} isEnemy
 * @property {(ax: number, ay: number, az: number, bx: number, by: number, bz: number) => boolean} lineOfSight   what an eye sees: world.sightLine (solids and sight blockers) and no smoke
 * @property {(ax: number, ay: number, az: number, bx: number, by: number, bz: number) => boolean} smokeBlocked  segmentBlockedBySmoke (shared/ballistics.js) with the live clouds
 * @property {(fromId: number, toId: number) => boolean} canSee   eye to head, chest or legs has lineOfSight; no FOV test
 * @property {(fromId: number, toId: number) => number} sightMask  which of them: a bit 1 << ZONE.* per zone centre (HEAD, TORSO, LIMB) in lineOfSight; 0 = unseen
 * @property {(id: number) => HeardSound[]} heard   drained on call
 * @property {() => Array<{id:number, kind:number, x:number, y:number, z:number, vx:number, vy:number, vz:number, owner:number, team:number, fuseLeft:number}>} projectiles
 * @property {() => SmokeState[]} smokes
 * @property {(id: number) => number} flashedUntil  server ms
 * @property {(team: number) => Spawn[]} spawns     0 = FFA list
 * @property {() => number} random                  match-seeded [0, 1)
 * @property {() => BotObjectiveView} objective     the round's objective (Demolition's bomb and site, Stronghold's site; empty elsewhere)
 */

// =============================================================== accounts ===

/**
 * What one match did for one human, from the server's own MatchPlayer tally (CONTRACT 6.7).
 * @typedef {Object} MatchTally
 * @property {number} kills
 * @property {number} deaths
 * @property {number} assists
 * @property {number} headshots
 * @property {number} bestStreak
 * @property {number} shots      trigger pulls
 * @property {number} hits       shots that damaged anyone (a shotgun blast is one)
 * @property {Record<CauseId, number>} killsBy  kills per cause
 * @property {Record<string, number>} medals  medal and streak step id -> times earned (ResultRow.medals; shared/medals.js medalXp prices each)
 * @property {number} [killXp]   what its kills earned, each priced by xpForKill as it happened (server/accounts/rules.js); absent = XP.KILL a kill
 * @property {number} [revives]  teammates revived (6.4 Revive); absent = 0
 * @property {number} [reviveXp] what its revives earned, XP.REVIVE each banked as it happened (server/accounts/rules.js); absent = XP.REVIVE a revive
 * @property {number} bounties   MOST WANTED bounties this player ended (6.4 "Bounty")
 * @property {number} [wavesCleared]  completed Graveyard waves witnessed alive or spectating after elimination
 * @property {boolean} won
 * @property {boolean} counted   had a body, is in the final rows, present >= COUNTED_MATCH_MIN_MS of live play
 * @property {boolean} botsOnly  other humans were present for less than half of the player's own live time (ruling A5): XP x0.25, no first-of-day or challenges, except in its first 3 counted matches (A4)
 */
/**
 * One line of the post-match XP breakdown.
 * @typedef {Object} XpLine
 * @property {'kills'|'assists'|'win'|'complete'|'firstOfDay'|'streak'|'challenge'|'dailySet'|'confirms'|'denies'|'bounty'|'revive'|'waves'} key
 * @property {string} label
 * @property {number} count
 * @property {number} xp
 * @property {boolean} held   held XP, banked at sign-in; false on every line since 2026-11-29 (a guest's challenge XP is paid as an account's)
 */
/**
 * @typedef {Object} ChallengeView
 * @property {string} id
 * @property {'daily'|'weekly'} period
 * @property {string} label
 * @property {number} progress
 * @property {number} target
 * @property {number} xp
 * @property {boolean} done
 * @property {number} endsAt   ms epoch: the end of its UTC day / week
 */
/**
 * @typedef {Object} CareerStats
 * @property {number} matches
 * @property {number} wins
 * @property {number} kills
 * @property {number} deaths
 * @property {number} assists
 * @property {number} headshots
 * @property {number} shots
 * @property {number} hits
 * @property {string} favWeapon  the cause with the most kills, '' = none
 */
/**
 * An account's invite link (it earns nothing: every bit of the game is free).
 * @typedef {Object} ReferralView
 * @property {string} code
 * @property {string} path       `/r/<code>`
 */
/**
 * Everything the client shows about the player outside a match.
 * @typedef {Object} ProfileView
 * @property {'guest'|'account'} kind
 * @property {string} name
 * @property {number} xp
 * @property {number} level
 * @property {number} into
 * @property {number} need
 * @property {number} prestige  times this profile has prestiged at level 100 (6.7 "Prestige")
 * @property {number} heldXp
 * @property {{camo: string, card: string, title: string}} equipped
 * @property {string[]} owned   usable level and supply unlock ids
 * @property {Array<{weapon:WeaponId, kills:number, tier:0|1|2|3}>} mastery
 * @property {Loadout[]} loadouts
 * @property {number} loadoutSlots
 * @property {ChallengeView[]} challenges
 * @property {{days: number, bonusXp: number}} streak  bonusXp = what the next first-of-day match adds
 * @property {string} tier      the visible skill-tier label derived server-side from the hidden rating (never the number)
 * @property {string|null} nextTier  the tier above `tier`, null at the top
 * @property {CareerStats} stats
 * @property {ReferralView|null} referral
 * @property {boolean} supporter donated to the game: the cosmetic Supporter badge, nothing else
 * @property {boolean} degraded  the server has no working store: nothing is saved
 */
/**
 * What the match just played earned (sent once per player after matchEnd).
 * @typedef {Object} MatchProgress
 * @property {number} matchId
 * @property {boolean} counted
 * @property {boolean} botsOnly   other humans were with the player for less than half of its live time (ruling A5)
 * @property {number} xpFactor     what every XP line was multiplied by: 0.25 for bots only, 1 otherwise (and for a player's first 3 counted matches, ruling A4)
 * @property {XpLine[]} lines
 * @property {number} xpBefore
 * @property {number} xpAfter
 * @property {number} levelBefore
 * @property {number} levelAfter
 * @property {string[]} unlocked  unlocksBetween(levelBefore, levelAfter)
 * @property {Array<{id: string, label: string, period: 'daily'|'weekly', before: number, after: number, target: number, done: boolean, xp: number}>} challenges
 * @property {boolean} held       the player is a guest (paid as an account is; its unlocks are its own, by level)
 * @property {number} heldXp      the guest's held XP after this match (only XP held before 2026-11-29; banked at sign-in)
 * @property {{unlockId:string, exhausted:boolean}|null} supplyDrop
 * @property {Array<{weapon:WeaponId, tier:1|2|3}>} masteryGained
 */
/**
 * A live challenge tick during a match.
 * @typedef {Object} ChallengeTick
 * @property {string} id
 * @property {string} label
 * @property {number} progress
 * @property {number} target
 * @property {boolean} done
 * @property {'daily'|'weekly'} [period] its period (optional, additive: the toast shows weeklies only when done)
 */
/**
 * What the server's accounts can do (in `welcome`).
 * @typedef {Object} AccountConfig
 * @property {string} google        the Google client id, '' = sign-in not set up
 * @property {boolean} dev          ?devlogin=<name> works (DEV_LOGIN=1, never in production)
 * @property {string} support       the Buy Me a Coffee page (an optional donation), '' = not offered: shown only
 *   when its Supporter badge can be granted (BMC_WEBHOOK_SECRET and GOOGLE_CLIENT_ID are set too)
 */

export {};
