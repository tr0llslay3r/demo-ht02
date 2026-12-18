// Headless frame renderer for testing the shaders, same two passes as the intro:
//   shot scene.glsl post.glsl W H out_prefix t1 t2 ...
// The scene renders into a fixed 320x180 mipmapped RGBA8 texture (nearest
// magnification), the post pass scales it up to W x H.
// Pass "-" as post.glsl to look at the raw 320x180 scene (W and H are ignored).
#ifndef GL_GLEXT_PROTOTYPES
#define GL_GLEXT_PROTOTYPES
#endif
#include <EGL/egl.h>
#include <GL/gl.h>
#include <GL/glext.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static GLuint prog(const char *fn) {
  FILE *f = fopen(fn, "rb");
  if (!f) { perror(fn); exit(1); }
  static char src[200000];
  src[fread(src, 1, sizeof src - 1, f)] = 0;
  fclose(f);
  const char *p = src;
  GLuint sh = glCreateShader(GL_FRAGMENT_SHADER);
  glShaderSource(sh, 1, &p, 0); glCompileShader(sh);
  GLint ok; glGetShaderiv(sh, GL_COMPILE_STATUS, &ok);
  if (!ok) { char log[8192]; glGetShaderInfoLog(sh, 8192, 0, log); printf("%s: %s\n", fn, log); exit(1); }
  GLuint pr = glCreateProgram(); glAttachShader(pr, sh); glLinkProgram(pr);
  return pr;
}

int main(int c, char **v) {
  enum { SW = 320, SH = 180 };
  int W = atoi(v[3]), H = atoi(v[4]);
  if (W < SW) W = SW;
  if (H < SH) H = SH;
  EGLDisplay d = eglGetDisplay(EGL_DEFAULT_DISPLAY);
  eglInitialize(d, 0, 0);
  EGLint ca[] = {EGL_SURFACE_TYPE, EGL_PBUFFER_BIT, EGL_RENDERABLE_TYPE, EGL_OPENGL_BIT,
                 EGL_RED_SIZE, 8, EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8, EGL_NONE};
  EGLConfig cf; EGLint n;
  eglChooseConfig(d, ca, &cf, 1, &n);
  EGLint pa[] = {EGL_WIDTH, W, EGL_HEIGHT, H, EGL_NONE};
  EGLSurface s = eglCreatePbufferSurface(d, cf, pa);
  eglBindAPI(EGL_OPENGL_API);
  EGLContext ctx = eglCreateContext(d, cf, EGL_NO_CONTEXT, 0);
  eglMakeCurrent(d, s, s, ctx);
  printf("%s\n", glGetString(GL_RENDERER));
  GLuint scene = prog(v[1]), post = strcmp(v[2], "-") ? prog(v[2]) : 0;
  GLint su = glGetUniformLocation(scene, "U"), pu = post ? glGetUniformLocation(post, "U") : -1;

  GLuint tex, fbo;
  glGenTextures(1, &tex); glBindTexture(GL_TEXTURE_2D, tex);
  glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, SW, SH, 0, GL_RGBA, GL_UNSIGNED_BYTE, 0);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
  glGenFramebuffers(1, &fbo); glBindFramebuffer(GL_FRAMEBUFFER, fbo);
  glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, tex, 0);

  unsigned char *buf = malloc(W * H * 3);
  for (int i = 6; i < c; i++) {
    float t = atof(v[i]);
    int ow = post ? W : SW, oh = post ? H : SH;
    glBindFramebuffer(GL_FRAMEBUFFER, fbo);
    glViewport(0, 0, SW, SH);
    glUseProgram(scene); glUniform4f(su, t, SW, SH, 0); glRecti(-1, -1, 1, 1);
    if (post) {
      glBindFramebuffer(GL_FRAMEBUFFER, 0);
      glGenerateMipmap(GL_TEXTURE_2D);
      glViewport(0, 0, W, H);
      glUseProgram(post); glUniform4f(pu, t, W, H, 0); glRecti(-1, -1, 1, 1);
    }
    glFinish();
    glReadPixels(0, 0, ow, oh, GL_RGB, GL_UNSIGNED_BYTE, buf);
    char fn[256]; sprintf(fn, "%s_%06.2f.ppm", v[5], t);
    FILE *o = fopen(fn, "wb"); fprintf(o, "P6 %d %d 255\n", ow, oh);
    for (int y = oh - 1; y >= 0; y--) fwrite(buf + y * ow * 3, 1, ow * 3, o);
    fclose(o);
  }
  return 0;
}
