import { mesh, motion, camera } from "./plates.js";

const vertex = `#version 300 es
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 plate;
layout(location=3) in vec3 finish;
uniform mat3 turn;
uniform vec4 lens;
uniform vec4 pose[40];
uniform vec4 bounds[40];
centroid out vec2 offset;
centroid out vec3 bevel;
flat out vec4 outline;
centroid out vec3 position;
centroid out vec3 surface;
centroid out vec4 material;

mat2 twist(float angle) {
  return mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
}

void main() {
  int i = int(plate.x);
  vec4 p = pose[i];
  if (p.x >= 1.) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  mat2 spin = twist(p.y * (.65 + .35 * p.x));
  mat2 hinge = twist(-.55 * smoothstep(0., .6, p.x));
  mat2 bank = twist(-1.28 * p.x * p.x);
  vec3 local = vec3(point.x, spin * point.yz * (1. + .044 * p.w));
  local.xy = hinge * local.xy;
  vec3 centre = turn * vec3(plate.y + p.z, 0., plate.z);
  vec3 rotated = turn * local;
  rotated.xz = bank * rotated.xz;
  position = centre + rotated;
  position.y -= p.x * 2.4;
  vec3 axis = vec3(normal.x, spin * normal.yz);
  axis.xy = hinge * axis.xy;
  surface = turn * axis;
  surface.xz = bank * surface.xz;
  bevel = vec3(finish.y + dot(local.yz, vec2(-.7, .55)) * smoothstep(0., .32, p.x), finish.z, p.x);
  // Only the -X faces can be seen from this camera.
  int j = max(0, i - 1);
  vec4 other = pose[j];
  outline = bounds[j];
  float contact = 1. - smoothstep(.035, .28, max(p.x, other.x));
  material = vec4(finish.x, abs(normal.x), p.w, contact);
  offset = twist(-other.y) * (local.yz + vec2(0., plate.z - outline.y)) / (1. + .044 * other.w);
  if (i == 0) offset = vec2(4.);
  // Blender: 16 degree camera roll, 94 mm lens, 36 mm film and vertical shift -.02.
  mat2 roll = mat2(.961262, .275637, -.275637, .961262);
  float depth = lens.x + position.y;
  vec2 focus = vec2(lens.y, .04);
  vec2 clip = roll * position.xz * (2. * 94. / 36.) + focus * depth;
  vec2 peg = roll * centre.xz * (2. * 94. / 36.) / (lens.x + centre.y) + focus;
  // Feed the near plates up from below and the far ones in from the right.
  // Narrow both arcs as the two stacks close around the amber band.
  float room = smoothstep(0., 9., abs(float(i - 17)));
  float arc = p.x * p.x;
  vec2 entry = i < 17 ? vec2((.34 + .31 * room) * arc, (-1.55 - peg.y) * arc * arc - .09 * p.x)
                      : vec2((1.65 + .35 * room - peg.x) * pow(p.x, 7.) - .35 * room * smoothstep(0., .76, p.x),
                             (.53 - peg.y) * smoothstep(.13, .88, p.x));
  clip += entry * depth;
  clip = mix(clip, vec2(1., -1. / lens.z) * depth, lens.w);
  float layer = i < 17 ? 1. : -1.;
  gl_Position = vec4(clip.x, clip.y * lens.z, depth - 16. + layer * p.x * 4., depth);
}`;

const fragment = `#version 300 es
precision highp float;
centroid in vec3 position;
centroid in vec3 surface;
centroid in vec4 material;
centroid in vec2 offset;
centroid in vec3 bevel;
flat in vec4 outline;
uniform vec4 lens;
uniform float dark;
out vec4 pixel;

// Rectangular studio lights reflected in brushed enamel, with a soft shoulder.
float strip(vec3 lamp, vec2 size, vec3 r) {
  vec3 across = normalize(cross(lamp, vec3(0, 0, 1)));
  vec3 up = cross(normalize(lamp), across);
  vec3 d = lamp - position;
  vec3 hit = r * length(d) - d;
  vec2 uv = abs(vec2(dot(hit, across), dot(hit, up))) - size * .5;
  return (1. - smoothstep(-.53, .94, max(uv.x, uv.y))) * step(0., dot(r, d));
}

void main() {
  vec3 n = normalize(surface);
  vec3 v = normalize(vec3(0., -lens.x, 0.) - position);
  vec3 r = reflect(-v, n);
  float grazing = 1. - clamp(dot(v, n), 0., 1.);
  float top = strip(vec3(-5,-5,8), vec2(4,1.8), r)
    + strip(vec3(3,1,6), vec2(1,7), r);
  float side = strip(vec3(-5,-2,0), vec2(.4,7), r)
    + strip(vec3(-2,-7,2), vec2(.3,8), r)
    + strip(vec3(7,-3,3), vec2(1.4,6), r);
  float warm = strip(vec3(3,-5,-3), vec2(3,1), r)
    + strip(vec3(-1,2,-6), vec2(4,1.5), r);
  float diffuse = max(0., dot(n, normalize(vec3(-5,-5,8) - position)));
  float fill = max(0., dot(n, normalize(vec3(-5,-2,0) - position)));
  float flare = 1. - smoothstep(-1.03, .27, offset.y + outline.y);
  float width = mix(outline.z, outline.w, flare);
  vec2 uv = abs(offset / vec2(width, outline.x));
  float gap = (dot(uv, uv * uv) - 1.) * min(width, outline.x) / 3.;
  float edge = mix(1., smoothstep(-.058, .125, gap), material.w);
  float face = smoothstep(.05, .98, material.y);
  float access = mix(1., .14 + .86 * edge, face);
  vec3 orange = vec3(.7305, .1119, .0212);
  vec3 amber = vec3(.7913, .314, .0782);
  vec3 enamel = mix(orange, amber, material.x);
  float light = .47 + .52 * diffuse + .49 * fill + .2 * max(0., n.z);
  vec3 base = enamel * light;
  float rim = .1 + .9 * grazing * grazing;
  float ridge = 4. * material.y * (1. - material.y);
  vec3 key = vec3(1., .8, .37) * top + vec3(.52, .22, .08) * side;
  key += vec3(1., .41, .045) * warm * (.39 + .66 * rim);
  float satin = pow(max(0., dot(n, normalize(vec3(.45,-.65,.61)))), 26.);
  float cap = smoothstep(-.12, .59, bevel.x);
  vec3 polish = key * (.66 + rim) + vec3(.2, .115, .085) * fill;
  polish += vec3(.51, .25, .09) * ridge;
  polish += vec3(.38, .39, .175) * cap * cap * face;
  vec3 linear = base * mix(vec3(1., .48, .28), vec3(1.), edge) * access + polish * access * access;
  linear *= mix(vec3(.86, .72, .6), vec3(1.), max(face * edge, min(1., top + warm * rim)));
  linear += vec3(.39, .092, .047) * satin + vec3(.34, .19, .11) * pow(max(0., n.z), 9.);
  linear += vec3(.05, .003, .0005) * (1. - edge) * face;
  linear += vec3(.12, .017, .015) * face * edge;
  linear += vec3(.21, .106, .017) * material.x * access;
  linear += vec3(.16, .09, .045) * ridge;
  linear *= mix(vec3(1.), vec3(.76, .52, .38), face * (1. - edge));
  linear *= mix(vec3(1.), vec3(.59, .29, .19), face * smoothstep(0., .4, bevel.z));
  linear += vec3(.58, .19, .068) * max(0., n.z) * bevel.z;
  linear += vec3(.27, .09, .028) * smoothstep(.05, .8, bevel.z) * pow(max(0., bevel.x), 2.);
  float bounce = smoothstep(.05, 1.15, position.y) * smoothstep(0., .95, -position.z);
  linear *= 1. - vec3(.21, .55, .62) * bounce * face;
  linear *= 1. - .32 * pow(bevel.y, 45.) * face * edge;
  linear *= mix(vec3(1.), vec3(.93, .89, .87), dark);
  linear += vec3(1., .44, .11) * (.07 * dark * rim + material.z * (.44 + .26 * face)) * access;
  pixel = vec4(1.055 * pow(linear, vec3(1. / 2.4)) - .055, 1.);
}`;

export function renderer(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  const { vertices, indices, bounds } = mesh();
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const logs = gl.getAttachedShaders(program)?.map(shader => gl.getShaderInfoLog(shader));
    throw new Error(`Receiver: ${gl.getProgramInfoLog(program)} ${logs?.join(" ")}`);
  }
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  const points = gl.createBuffer();
  const faces = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, points);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, faces);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  for (let i = 0; i < 4; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 48, i * 12);
  }
  const turn = gl.getUniformLocation(program, "turn");
  const lens = gl.getUniformLocation(program, "lens");
  const pose = gl.getUniformLocation(program, "pose[0]");
  const dark = gl.getUniformLocation(program, "dark");
  gl.uniform4fv(gl.getUniformLocation(program, "bounds[0]"), bounds);
  const animate = motion();
  return {
    draw(seconds, yaw, tilt, shade, headroom) {
      const view = camera(seconds, yaw, tilt);
      gl.uniformMatrix3fv(turn, false, view.turn);
      gl.uniform4f(lens, view.distance, view.shift, gl.drawingBufferWidth / gl.drawingBufferHeight, headroom * view.wide);
      gl.uniform4fv(pose, animate(seconds));
      gl.uniform1f(dark, shade);
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
    },
    dispose() {
      gl.deleteBuffer(points);
      gl.deleteBuffer(faces);
      gl.useProgram(null);
      gl.deleteProgram(program);
    },
  };
}
