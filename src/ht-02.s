# ============================================================================
#  H T - 0 2   " S I G N A L "     a 64k intro for Linux / x86-64
#
#  - pure x86-64 assembly (GNU as, intel syntax)
#  - SDL2 for window / GL context / audio, OpenGL for the effects
#  - the scene renders at a fixed 320x180 (oldschool low-res), the post pass
#    scales it up with nearest-neighbour sampling and a CRT look
#  - tracker player: 6 channels (4 Paula-style, hard L R R L, + 2 drum
#    channels), wavetable instruments built at startup, MOD-style effects,
#    song from src/song.txt (packed by tools/song.py into build/song.s)
#
#  usage:  ./ht-02        fullscreen
#          ./ht-02 -w     windowed (1280x720)
#          ./ht-02 -o     render soundtrack to ht-02.wav and exit
#          ./ht-02 -v     render the whole intro to ht-02.mp4 (1080p60, needs ffmpeg)
# ============================================================================

        .intel_syntax noprefix

        .set SR,      44100
        .set SCW,     320               # scene resolution (fixed)
        .set SCH,     180

# --- tracker timing: 125 BPM, speed 6 = 50 Hz ticks (PAL vblank)
        .set TICK,    882               # samples per tick, 44100 / 50
        .set SPEED,   6                 # ticks per row (one row = a 16th note)
        .set ROWS,    64                # rows per pattern (7.68 s)
        .set NCH,     6                 # channels: 0 L, 1 R, 2 R, 3 L, 4-5 centre

# --- the song: NORDER, NSAMP (= NORDER * ROWS * SPEED * TICK), FEND, order,
#     pattab, patdata. Format: see tools/song.py
        .include "build/song.s"

# --- wave bank (floats): 4 one-cycle waves of 256, then one-shot drums.
#     Every length is a power of 2 (render_tick masks indices with it)
        .set W_SIN,   0
        .set W_SAW,   256
        .set W_TRI,   512
        .set W_SQR,   768
        .set W_KICK,  1024              # 8192 samples
        .set W_SNR,   9216              # 8192
        .set W_HAT,   17408             # 2048
        .set W_NOISE, 19456             # 32768, looped: static with crackle
        .set W_CRASH, 52224             # 32768
        .set NWAVE,   84992
        .set NPITCH,  1536              # pitch table: 96 notes (C-0..B-7) * 16

# --- instrument record (insts), ISIZE bytes
        .set I_START, 0                 # long:  first sample in the wave bank
        .set I_MASK,  4                 # long:  length - 1
        .set I_LOOP,  8                 # long:  1 = looped wave, 0 = one-shot
        .set I_MUL,   12                # float: step = ftab[pitch] * mul (C-4 = ftab 1.0)
        .set I_GAIN,  16                # float: output gain
        .set I_DEC,   20                # float: amplitude envelope factor per tick
        .set I_CUT,   24                # float: lowpass coefficient (1 = open)
        .set I_CENV,  28                # float: + filter envelope amount
        .set I_CDEC,  32                # float: filter envelope factor per tick
        .set I_PWM,   36                # float: weight of the shifted saw (1 = pulse, 0 = off)
        .set I_PW,    40                # float: PWM duty centre, in samples of 256
        .set I_PWD,   44                # float: PWM duty LFO depth, in samples
        .set I_PWR,   48                # float: PWM LFO rate, cycles per tick
        .set ISIZE,   52

# --- voice record (voices, one per channel), VSIZE bytes
        .set V_POS,   0                 # float: position in the wave, in samples
        .set V_INC,   4                 # float: step per output sample (per tick)
        .set V_GAIN,  8                 # float: output gain, smoothed per sample
        .set V_TGT,   12                # float: gain target (per tick)
        .set V_ENV,   16                # float: amplitude envelope
        .set V_FENV,  20                # float: filter envelope
        .set V_Y1,    24                # float: lowpass states
        .set V_Y2,    28
        .set V_CUT,   32                # float: lowpass coefficient (per tick)
        .set V_DUTY,  36                # float: PWM shift (per tick)
        .set V_PWPH,  40                # float: PWM LFO phase
        .set V_PITCH, 44                # int:   pitch in 1/16 semitones, C-0 = 0
        .set V_TARG,  48                # int:   tone porta target pitch
        .set V_VOL,   52                # int:   channel volume 0..64
        .set V_INST,  56                # quad:  instrument record, 0 = none yet
        .set V_ACT,   64                # byte:  1 = playing (a one-shot clears it at its end)
        .set V_EFF,   65                # byte:  this row's effect
        .set V_PAR,   66                # byte:  and its parameter (V_EFF + 1: cleared as a word)
        .set V_VPOS,  67                # byte:  vibrato phase, 256 = one cycle
        .set V_VSPD,  68                # byte:  vibrato speed memory
        .set V_VDEP,  69                # byte:  vibrato depth memory
        .set V_PMEM,  70                # byte:  tone porta speed memory
        .set VSIZE,   72

# ---------------------------------------------------------------------------
#  helper macros
# ---------------------------------------------------------------------------

# wrap phase register into [0,1)
        .macro WRAP r
        comiss  \r, [rip+F1]
        jb      77f
        subss   \r, [rip+F1]
77:
        .endm

# xmm0 = phase += inc  (memory operands)
        .macro OSC ph, inc
        movss   xmm0, [rip+\ph]
        addss   xmm0, [rip+\inc]
        WRAP    xmm0
        movss   [rip+\ph], xmm0
        .endm

# xmm0 (phase 0..1)  ->  xmm0 = sin(2*pi*phase)      clobbers xmm1, xmm2
        .macro SINE
        addss   xmm0, xmm0
        subss   xmm0, [rip+F1]                  # x in [-1,1)
        movaps  xmm1, xmm0
        andps   xmm1, [rip+ABSMASK]             # |x|
        movss   xmm2, [rip+F1]
        subss   xmm2, xmm1
        mulss   xmm0, xmm2
        mulss   xmm0, [rip+F4]                  # y = 4x(1-|x|)
        movaps  xmm1, xmm0
        andps   xmm1, [rip+ABSMASK]
        mulss   xmm1, xmm0
        subss   xmm1, xmm0
        mulss   xmm1, [rip+F0225]
        addss   xmm0, xmm1                      # y += .225(y|y|-y)
        xorps   xmm0, [rip+SIGNMASK]
        .endm

# xmm0 (phase) -> saw in [-1,1)
        .macro SAW
        addss   xmm0, xmm0
        subss   xmm0, [rip+F1]
        .endm

# xmm0 = white noise [-1,1)      state in r15d
        .macro NOISE
        imul    r15d, r15d, 1664525
        add     r15d, 1013904223
        cvtsi2ss xmm0, r15d
        mulss   xmm0, [rip+FINV31]
        .endm

# mem *= const
        .macro DECAY v, k
        movss   xmm0, [rip+\v]
        mulss   xmm0, [rip+\k]
        movss   [rip+\v], xmm0
        .endm

# one-pole lowpass: state += c * (xin - state); result in xin
        .macro LP xin, c, st
        subss   \xin, [rip+\st]
        mulss   \xin, \c
        addss   \xin, [rip+\st]
        movss   [rip+\st], \xin
        .endm

# one-pole lowpass on registers: y += c * (x - y)          clobbers x
        .macro LPR x, c, y
        subss   \x, \y
        mulss   \x, \c
        addss   \y, \x
        .endm

# ===========================================================================
        .section .rodata
        .balign 16
ABSMASK:  .long 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff
SIGNMASK: .long 0x80000000, 0x80000000, 0x80000000, 0x80000000

F1:       .float 1.0
F4:       .float 4.0
FHALF:    .float 0.5
F0225:    .float 0.225
FINV31:   .float 4.656612873e-10
F3:       .float 3.0
FM3:      .float -3.0
F27:      .float 27.0
F9:       .float 9.0
FINV60:   .float 0.016666668
FINV64:   .float 0.015625
FINV256:  .float 0.00390625
FMASTER:  .float 0.9
FLED:     .float 0.55                   # LED filter: one-pole, about 5.6 kHz
FSMOOTH:  .float 0.01                   # per-sample gain smoothing (about 2 ms)
FTAB0:    .float 0.0625                 # ftab[0]: C-0 = C-4 / 16
FFINE:    .float 1.0036166              # 2^(1/192): 1/16 semitone
# drum generators
FKBASE:   .float 0.00102041             # kick: 45 Hz
FKSW:     .float 0.00351474             #       + 155 Hz sweep
FKDEC:    .float 0.99945
FKPDEC:   .float 0.9985
FSINC:    .float 0.0041950              # snare: 185 Hz tone
FSTDEC:   .float 0.9988
FSNDEC:   .float 0.99945
FSNT:     .float 0.5
FSNN:     .float 0.8
FSNC:     .float 0.45
FHDEC:    .float 0.9975                 # hat
FPOP:     .float 0.996                  # static: |noise| above this pops at full level
FSTAT:    .float 0.3                    #         the rest is quiet hiss
FCRDEC:   .float 0.99988                # crash

# channel pan (L, R): Paula's hard L R R L, then the two centred drum channels
pans:     .float 1, 0,  0, 1,  0, 1,  1, 0,  0.7, 0.7,  0.7, 0.7

# instruments, numbered from 01 in the song. mul 1.518734 = 256 * 261.63 Hz / 44100:
# one 256-sample cycle per period at C-4; the one-shots play at their own rate at C-4
        .macro INST start, len, loop, mul, gain, dec, cut, cenv, cdec, pwm=0, pw=0, pwd=0, pwr=0
        .long   \start, \len-1, \loop
        .float  \mul, \gain, \dec, \cut, \cenv, \cdec, \pwm, \pw, \pwd, \pwr
        .endm
#                start   len  loop mul       gain  dec    cut   cenv  cdec  pwm pw   pwd  pwr
insts:  INST    W_SAW,  256,  1, 1.518734, 0.19, 0.96,  1,    0,    1,    1,  128, 100, 0.02  # 01 pulse, PWM
        INST    W_SAW,  256,  1, 1.518734, 0.22, 0.9,   0.25, 0,    1                       # 02 saw
        INST    W_TRI,  256,  1, 1.518734, 0.35, 0.985, 1,    0,    1                       # 03 triangle
        INST    W_SQR,  256,  1, 1.518734, 0.16, 0.998, 0.5,  0,    1                       # 04 square lead
        INST    W_KICK, 8192, 0, 1,        0.9,  1,     1,    0,    1                       # 05 kick
        INST    W_SNR,  8192, 0, 1,        0.5,  1,     1,    0,    1                       # 06 snare
        INST    W_HAT,  2048, 0, 1,        0.22, 1,     1,    0,    1                       # 07 closed hat
        INST    W_SAW,  256,  1, 1.518734, 0.36, 0.93,  0.04, 0.35, 0.75                    # 08 bass, filter env
        INST    W_NOISE,32768,1, 1,        0.3,  1,     0.45, 0,    1                       # 09 static (loop)
        INST    W_SAW,  256,  1, 1.518734, 0.17, 0.993, 0.22, 0.2,  0.9,  1,  128, 70,  0.01  # 0A soft pulse
        INST    W_CRASH,32768,0, 1,        0.3,  1,     1,    0,    1                       # 0B crash

title:    .asciz "SIGNAL :: ht-02"
# ask for the discrete NVIDIA GPU on hybrid laptops (same as prime-run),
# never overriding what the user already set
env1n:    .asciz "__NV_PRIME_RENDER_OFFLOAD"
env1v:    .asciz "1"
env2n:    .asciz "__GLX_VENDOR_LIBRARY_NAME"
env2v:    .asciz "nvidia"
env3n:    .asciz "__VK_LAYER_NV_optimus"
env3v:    .asciz "NVIDIA_only"
nvjson:   .asciz "/usr/share/glvnd/egl_vendor.d/10_nvidia.json"
uname:    .asciz "U"
msg_gen:  .asciz "ht-02 :: synthesizing soundtrack..."
msg_wav:  .asciz "wrote ht-02.wav"
msg_vid0: .asciz "ht-02 :: rendering 1080p60 video through ffmpeg..."
msg_vid:  .asciz "wrote ht-02.mp4"
ffcmd:    .ascii "ffmpeg -loglevel error -stats -y -f rawvideo -pix_fmt rgb24 -s 1920x1080 -r 60 -i - "
          .ascii "-i ht-02.wav -vf vflip -c:v libx264 -preset slow -crf 16 -x264-params aq-mode=3 -pix_fmt yuv420p "
          .asciz "-c:a aac -b:a 320k -shortest ht-02.mp4"
wmode:    .asciz "w"
wavname:  .asciz "ht-02.wav"
wbmode:   .asciz "wb"

wavhdr: .ascii "RIFF"
        .long  36 + NSAMP*8
        .ascii "WAVEfmt "
        .long  16
        .short 3, 2                     # IEEE float, stereo
        .long  SR, SR*8
        .short 8, 32
        .ascii "data"
        .long  NSAMP*8

shader_src:
        .incbin "build/shader.glsl"
        .byte 0
post_src:
        .incbin "build/post.glsl"
        .byte 0

# ===========================================================================
        .data
        .balign 8
srcptr: .quad shader_src
postptr:.quad post_src
aspec:  .long  SR                       # freq
        .short 0x8120                   # AUDIO_F32SYS
        .byte  2, 0                     # channels, silence
        .short 4096, 0                  # samples, padding
        .long  0                        # size
        .quad  0, 0                     # callback, userdata

# ===========================================================================
        .bss
        .balign 16
voices:  .skip NCH*VSIZE
wbank:   .skip NWAVE*4
ftab:    .skip NPITCH*4
tick:    .skip 4
        .balign 8
musbuf: .skip 8
win:    .skip 8
t0:     .skip 8
pfreq:  .skip 8
uloc:   .skip 4
puloc:  .skip 4
prog:   .skip 4
pprog:  .skip 4
fbo:    .skip 4
tex:    .skip 4
ofbo:   .skip 4                         # post pass target: 0 = window, else video
orbo:   .skip 4
vmode:  .skip 4
adev:   .skip 4
ww:     .skip 4
wh:     .skip 4
status: .skip 4
event:  .skip 64
logbuf: .skip 4096

# ===========================================================================
        .text
        .globl main

# ---------------------------------------------------------------------------
#  the tracker player
#
#  The whole song is rendered into musbuf before the show starts. For each
#  order entry, each of its 64 rows: parse_row decodes the packed row (notes,
#  instruments, row-start effects), then for each of the 6 ticks: do_tick runs
#  the per-tick effects and envelopes and works out each voice's step, gain
#  target, filter and PWM duty; render_tick adds TICK samples of every playing
#  voice to musbuf. master then runs the LED filter and softclip over it all.
#
#  Registers, synth and its callees: r12 = musbuf write position (render_tick
#  reads it), r14 = packed pattern position (parse_row advances it), rbx = the
#  voice inside a routine (saved by it). Everything else is scratch; voice and
#  player state live in memory (voices, tick). xmm registers are all scratch.
# ---------------------------------------------------------------------------

# mkwaves: build the wave bank and the pitch table        clobbers r15d (noise)
mkwaves:
        push    r15
        lea     rdi, [rip+wbank]
        # periodic waves, one 256-sample cycle each
        xor     ecx, ecx
1:      cvtsi2ss xmm0, ecx
        mulss   xmm0, [rip+FINV256]             # phase 0..1
        movaps  xmm3, xmm0
        SINE
        movss   [rdi+rcx*4+W_SIN*4], xmm0
        movaps  xmm0, xmm3
        SAW
        movss   [rdi+rcx*4+W_SAW*4], xmm0
        andps   xmm0, [rip+ABSMASK]
        addss   xmm0, xmm0
        subss   xmm0, [rip+F1]                  # triangle = 2|saw| - 1
        movss   [rdi+rcx*4+W_TRI*4], xmm0
        mov     eax, 0x3f800000                 # square: +1, then -1
        cmp     ecx, 128
        jb      2f
        mov     eax, 0xbf800000
2:      mov     [rdi+rcx*4+W_SQR*4], eax
        inc     ecx
        cmp     ecx, 256
        jb      1b

        # kick: sine, pitch sweeps from 200 Hz down to 45 Hz, exponential decay
        xorps   xmm3, xmm3                      # phase
        movss   xmm4, [rip+F1]                  # amplitude envelope
        movss   xmm5, [rip+F1]                  # pitch envelope
        xor     ecx, ecx
3:      movss   xmm6, xmm5
        mulss   xmm6, [rip+FKSW]
        addss   xmm6, [rip+FKBASE]
        addss   xmm3, xmm6
        WRAP    xmm3
        movaps  xmm0, xmm3
        SINE
        mulss   xmm0, xmm4
        movss   [rdi+rcx*4+W_KICK*4], xmm0
        mulss   xmm4, [rip+FKDEC]
        mulss   xmm5, [rip+FKPDEC]
        inc     ecx
        cmp     ecx, 8192
        jb      3b

        # snare: lowpassed noise + a short 185 Hz tone
        mov     r15d, 0x1337
        xorps   xmm3, xmm3                      # tone phase
        movss   xmm4, [rip+F1]                  # tone envelope
        movss   xmm5, [rip+F1]                  # noise envelope
        xorps   xmm7, xmm7                      # noise lowpass state
        movss   xmm8, [rip+FSNC]
        xor     ecx, ecx
4:      addss   xmm3, [rip+FSINC]
        WRAP    xmm3
        movaps  xmm0, xmm3
        SINE
        mulss   xmm0, xmm4
        mulss   xmm0, [rip+FSNT]
        movaps  xmm6, xmm0
        NOISE
        LPR     xmm0, xmm8, xmm7
        movaps  xmm0, xmm7
        mulss   xmm0, xmm5
        mulss   xmm0, [rip+FSNN]
        addss   xmm0, xmm6
        movss   [rdi+rcx*4+W_SNR*4], xmm0
        mulss   xmm4, [rip+FSTDEC]
        mulss   xmm5, [rip+FSNDEC]
        inc     ecx
        cmp     ecx, 8192
        jb      4b

        # closed hat: differentiated (highpassed) noise, very short
        xorps   xmm6, xmm6                      # previous noise sample
        movss   xmm4, [rip+F1]
        xor     ecx, ecx
5:      NOISE
        movaps  xmm1, xmm0
        subss   xmm0, xmm6
        movss   xmm6, xmm1
        mulss   xmm0, xmm4
        movss   [rdi+rcx*4+W_HAT*4], xmm0
        mulss   xmm4, [rip+FHDEC]
        inc     ecx
        cmp     ecx, 2048
        jb      5b

        # static: quiet hiss with sparse full-level pops (crackle), looped
        xor     ecx, ecx
7:      NOISE
        movaps  xmm1, xmm0
        andps   xmm1, [rip+ABSMASK]
        comiss  xmm1, [rip+FPOP]
        ja      8f
        mulss   xmm0, [rip+FSTAT]
8:      movss   [rdi+rcx*4+W_NOISE*4], xmm0
        inc     ecx
        cmp     ecx, 32768
        jb      7b

        # crash: differentiated noise with a long decay
        xorps   xmm6, xmm6
        movss   xmm4, [rip+F1]
        xor     ecx, ecx
9:      NOISE
        movaps  xmm1, xmm0
        subss   xmm0, xmm6
        mulss   xmm0, [rip+FHALF]
        addss   xmm0, xmm1                      # half highpassed: brighter than white, not as thin as the hat
        movss   xmm6, xmm1
        mulss   xmm0, xmm4
        movss   [rdi+rcx*4+W_CRASH*4], xmm0
        mulss   xmm4, [rip+FCRDEC]
        inc     ecx
        cmp     ecx, 32768
        jb      9b

        # pitch table: step factor per 1/16 semitone, 1.0 at C-4 (pitch 768)
        lea     rdi, [rip+ftab]
        movss   xmm0, [rip+FTAB0]
        xor     ecx, ecx
6:      movss   [rdi+rcx*4], xmm0
        mulss   xmm0, [rip+FFINE]
        inc     ecx
        cmp     ecx, NPITCH
        jb      6b
        pop     r15
        ret

# trig: (re)start the voice at rbx from the top of its wave    clobbers nothing
trig:
        mov     dword ptr [rbx+V_POS], 0
        mov     dword ptr [rbx+V_ENV], 0x3f800000
        mov     dword ptr [rbx+V_FENV], 0x3f800000
        mov     byte ptr [rbx+V_ACT], 1
        ret

# parse_row: decode the packed row at r14 (advances r14) into the voices
#            clobbers eax, ecx, edx, r8-r11
parse_row:
        push    rbx
        movzx   r10d, byte ptr [r14]            # channel mask
        inc     r14
        lea     rbx, [rip+voices]
        mov     r11d, NCH
.Lpch:  mov     word ptr [rbx+V_EFF], 0         # effects last one row (V_EFF, V_PAR)
        shr     r10d, 1
        jnc     .Lpnext
        movzx   r8d, byte ptr [r14]             # header: 1 note, 2 instrument, 4 effect
        inc     r14
        mov     r9d, -1                         # no note
        test    r8d, 1
        jz      1f
        movzx   r9d, byte ptr [r14]
        inc     r14
1:      test    r8d, 2
        jz      2f
        movzx   eax, byte ptr [r14]             # instrument 1..
        inc     r14
        dec     eax
        imul    eax, eax, ISIZE
        lea     rcx, [rip+insts]
        add     rax, rcx
        mov     [rbx+V_INST], rax
        mov     dword ptr [rbx+V_VOL], 64
2:      test    r8d, 4
        jz      3f
        movzx   eax, byte ptr [r14]
        movzx   ecx, byte ptr [r14+1]
        add     r14, 2
        mov     [rbx+V_EFF], al
        mov     [rbx+V_PAR], cl
        cmp     eax, 0xC                        # Cxx: set volume
        jne     21f
        mov     edx, 64
        cmp     ecx, edx
        cmova   ecx, edx
        mov     [rbx+V_VOL], ecx
        jmp     3f
21:     cmp     eax, 4                          # 4xy vibrato: nonzero x / y update the memory
        jne     22f
        mov     edx, ecx
        shr     edx, 4
        jz      211f
        mov     [rbx+V_VSPD], dl
211:    and     ecx, 15
        jz      3f
        mov     [rbx+V_VDEP], cl
        jmp     3f
22:     cmp     eax, 3                          # 3xx tone porta: nonzero xx updates the memory
        jne     3f
        test    ecx, ecx
        jz      3f
        mov     [rbx+V_PMEM], cl
        # the note
3:      test    r9d, r9d
        js      .Lpnext
        cmp     r9d, 255
        jne     4f
        mov     dword ptr [rbx+V_ENV], 0        # note off: the gain ramps down
        jmp     .Lpnext
4:      shl     r9d, 4                          # pitch in 1/16 semitones
        mov     [rbx+V_TARG], r9d
        cmp     byte ptr [rbx+V_EFF], 3         # tone porta to a playing note: no trigger
        jne     5f
        cmp     byte ptr [rbx+V_ACT], 0
        jne     .Lpnext
5:      mov     [rbx+V_PITCH], r9d
        mov     byte ptr [rbx+V_VPOS], 0
        call    trig
.Lpnext:
        add     rbx, VSIZE
        dec     r11d
        jnz     .Lpch
        pop     rbx
        ret

# do_tick: per-tick effects and envelopes for every voice; sets V_INC, V_TGT,
#          V_CUT, V_DUTY for render_tick        clobbers eax-edx, r8-r11, xmm0-2
do_tick:
        push    rbx
        lea     rbx, [rip+voices]
        mov     r11d, NCH
.Ltv:   mov     r10, [rbx+V_INST]
        test    r10, r10
        jz      .Ltnext
        mov     r8d, [rbx+V_PITCH]              # this tick's pitch (arp/vibrato add to it)
        movzx   eax, byte ptr [rbx+V_EFF]
        movzx   ecx, byte ptr [rbx+V_PAR]
        test    eax, eax
        jnz     .Lt1
        # 0xy arpeggio: tick % 3 = 0 note, 1 note + x, 2 note + y
        mov     eax, [rip+tick]
        xor     edx, edx
        mov     r9d, 3
        div     r9d
        test    edx, edx
        jz      .Ltfx
        cmp     edx, 1
        jne     1f
        shr     ecx, 4
        jmp     2f
1:      and     ecx, 15
2:      shl     ecx, 4
        add     r8d, ecx
        jmp     .Ltfx
.Lt1:   cmp     eax, 4
        je      .Lvib
        cmp     dword ptr [rip+tick], 0         # the rest act on ticks 1..5 only
        je      .Ltfx
        cmp     eax, 1                          # 1xx porta up
        jne     .Lt2
        add     r8d, ecx
        jmp     .Ltsetp
.Lt2:   cmp     eax, 2                          # 2xx porta down
        jne     .Lt3
        sub     r8d, ecx
        jmp     .Ltsetp
.Lt3:   cmp     eax, 3                          # 3xx tone porta towards V_TARG
        jne     .LtA
        movzx   ecx, byte ptr [rbx+V_PMEM]
        mov     edx, [rbx+V_TARG]
        cmp     r8d, edx
        jg      1f
        add     r8d, ecx
        cmp     r8d, edx
        cmovg   r8d, edx
        jmp     .Ltsetp
1:      sub     r8d, ecx
        cmp     r8d, edx
        cmovl   r8d, edx
        jmp     .Ltsetp
.LtA:   cmp     eax, 0xA                        # Axy volume slide: +x -y
        jne     .LtE
        mov     edx, ecx
        shr     edx, 4
        and     ecx, 15
        sub     edx, ecx
        add     edx, [rbx+V_VOL]
        xor     ecx, ecx
        cmp     edx, ecx
        cmovl   edx, ecx
        mov     ecx, 64
        cmp     edx, ecx
        cmovg   edx, ecx
        mov     [rbx+V_VOL], edx
        jmp     .Ltfx
.LtE:   cmp     eax, 0xE                        # E9x retrigger every x ticks
        jne     .Ltfx
        mov     eax, ecx
        shr     eax, 4
        cmp     eax, 9
        jne     .Ltfx
        and     ecx, 15
        jz      .Ltfx
        mov     eax, [rip+tick]
        xor     edx, edx
        div     ecx
        test    edx, edx
        jnz     .Ltfx
        call    trig
        jmp     .Ltfx
.Ltsetp:                                        # porta: the note's pitch itself moves
        xor     eax, eax
        test    r8d, r8d
        cmovs   r8d, eax
        mov     eax, NPITCH-1
        cmp     r8d, eax
        cmovg   r8d, eax
        mov     [rbx+V_PITCH], r8d
        jmp     .Ltfx
.Lvib:  # 4xy vibrato: pitch + sin(phase) * depth/8 semitones, phase += speed/64 cycle
        movzx   eax, byte ptr [rbx+V_VPOS]
        movzx   ecx, byte ptr [rbx+V_VSPD]
        lea     ecx, [rax+rcx*4]
        mov     [rbx+V_VPOS], cl
        cvtsi2ss xmm0, eax
        mulss   xmm0, [rip+FINV256]
        SINE
        movzx   eax, byte ptr [rbx+V_VDEP]
        add     eax, eax
        cvtsi2ss xmm1, eax
        mulss   xmm0, xmm1
        cvtss2si eax, xmm0
        add     r8d, eax
.Ltfx:  # pitch -> step per output sample
        xor     eax, eax
        test    r8d, r8d
        cmovs   r8d, eax
        mov     eax, NPITCH-1
        cmp     r8d, eax
        cmovg   r8d, eax
        lea     rax, [rip+ftab]
        movss   xmm0, [rax+r8*4]
        mulss   xmm0, [r10+I_MUL]
        movss   [rbx+V_INC], xmm0
        # gain target = volume/64 * envelope * instrument gain, 0 once a one-shot ended
        xorps   xmm0, xmm0
        cmp     byte ptr [rbx+V_ACT], 0
        je      1f
        cvtsi2ss xmm0, dword ptr [rbx+V_VOL]
        mulss   xmm0, [rip+FINV64]
        mulss   xmm0, [rbx+V_ENV]
        mulss   xmm0, [r10+I_GAIN]
1:      movss   [rbx+V_TGT], xmm0
        movss   xmm0, [rbx+V_ENV]
        mulss   xmm0, [r10+I_DEC]
        movss   [rbx+V_ENV], xmm0
        # lowpass coefficient = cut + cenv * filter envelope
        movss   xmm0, [rbx+V_FENV]
        movaps  xmm1, xmm0
        mulss   xmm0, [r10+I_CENV]
        addss   xmm0, [r10+I_CUT]
        minss   xmm0, [rip+F1]
        movss   [rbx+V_CUT], xmm0
        mulss   xmm1, [r10+I_CDEC]
        movss   [rbx+V_FENV], xmm1
        # PWM: duty = pw + pwd * sin(lfo)
        movss   xmm0, [rbx+V_PWPH]
        addss   xmm0, [r10+I_PWR]
        WRAP    xmm0
        movss   [rbx+V_PWPH], xmm0
        SINE
        mulss   xmm0, [r10+I_PWD]
        addss   xmm0, [r10+I_PW]
        movss   [rbx+V_DUTY], xmm0
.Ltnext:
        add     rbx, VSIZE
        dec     r11d
        jnz     .Ltv
        pop     rbx
        ret

# render_tick: add TICK stereo samples of every playing voice at r12
#   per sample: step, nearest wave lookup minus the offset copy (PWM),
#   2-pole lowpass, gain smoothed towards V_TGT, pan
#   clobbers eax, ecx, rsi, rdi, r8-r11, xmm0-15
render_tick:
        push    rbx
        lea     rbx, [rip+voices]
        lea     r11, [rip+pans]
        mov     r10d, NCH
.Lrv:   mov     r9, [rbx+V_INST]
        test    r9, r9
        jz      .Lrnext
        cmp     byte ptr [rbx+V_ACT], 0
        je      .Lrnext
        mov     esi, [r9+I_START]
        lea     rax, [rip+wbank]
        lea     rsi, [rax+rsi*4]                # the wave
        mov     r8d, [r9+I_MASK]
        lea     eax, [r8+1]
        cvtsi2ss xmm13, eax                     # its length
        movss   xmm3, [rbx+V_POS]
        movss   xmm4, [rbx+V_INC]
        movss   xmm5, [rbx+V_GAIN]
        movss   xmm6, [rbx+V_TGT]
        movss   xmm7, [rbx+V_Y1]
        movss   xmm8, [rbx+V_Y2]
        movss   xmm9, [rbx+V_CUT]
        movss   xmm10, [rbx+V_DUTY]
        movss   xmm11, [r9+I_PWM]
        movss   xmm12, [r11]                    # pan L
        movss   xmm14, [r11+4]                  # pan R
        movss   xmm15, [rip+FSMOOTH]
        mov     rdi, r12
        mov     ecx, TICK
.Lrs:   addss   xmm3, xmm4
        comiss  xmm3, xmm13
        jb      1f
        cmp     dword ptr [r9+I_LOOP], 0
        je      .Lrend                          # a one-shot ran out
        subss   xmm3, xmm13
1:      cvttss2si eax, xmm3
        and     eax, r8d
        movss   xmm0, [rsi+rax*4]
        movaps  xmm1, xmm3
        addss   xmm1, xmm10
        cvttss2si eax, xmm1
        and     eax, r8d
        movss   xmm1, [rsi+rax*4]
        mulss   xmm1, xmm11
        subss   xmm0, xmm1                      # saw - shifted saw = pulse
        LPR     xmm0, xmm9, xmm7
        movaps  xmm0, xmm7
        LPR     xmm0, xmm9, xmm8
        movaps  xmm1, xmm6
        subss   xmm1, xmm5
        mulss   xmm1, xmm15
        addss   xmm5, xmm1                      # gain += (target - gain) * k
        movaps  xmm0, xmm8
        mulss   xmm0, xmm5
        movaps  xmm1, xmm0
        mulss   xmm0, xmm12
        mulss   xmm1, xmm14
        addss   xmm0, [rdi]
        movss   [rdi], xmm0
        addss   xmm1, [rdi+4]
        movss   [rdi+4], xmm1
        add     rdi, 8
        dec     ecx
        jnz     .Lrs
        jmp     .Lrstore
.Lrend: mov     byte ptr [rbx+V_ACT], 0
.Lrstore:
        movss   [rbx+V_POS], xmm3
        movss   [rbx+V_GAIN], xmm5
        movss   [rbx+V_Y1], xmm7
        movss   [rbx+V_Y2], xmm8
.Lrnext:
        add     rbx, VSIZE
        add     r11, 8
        dec     r10d
        jnz     .Lrv
        pop     rbx
        ret

# master: LED filter (fixed one-pole lowpass), gain, softclip over all of musbuf
master:
        mov     rdi, [rip+musbuf]
        mov     ecx, NSAMP
        xorps   xmm6, xmm6                      # L state
        xorps   xmm7, xmm7                      # R state
        movss   xmm5, [rip+FLED]
1:      movss   xmm0, [rdi]
        LPR     xmm0, xmm5, xmm6
        movaps  xmm0, xmm6
        mulss   xmm0, [rip+FMASTER]
        call    softclip
        movss   [rdi], xmm0
        movss   xmm0, [rdi+4]
        LPR     xmm0, xmm5, xmm7
        movaps  xmm0, xmm7
        mulss   xmm0, [rip+FMASTER]
        call    softclip
        movss   [rdi+4], xmm0
        add     rdi, 8
        dec     ecx
        jnz     1b
        ret

# synth: render the whole song into musbuf (stereo float)
synth:
        push    rbx
        push    rbp
        push    r12
        push    r13
        push    r14
        push    r15
        call    mkwaves
        mov     r12, [rip+musbuf]
        lea     r13, [rip+order]
        lea     r15, [r13+NORDER]
.Lord:  movzx   eax, byte ptr [r13]             # next pattern
        lea     rdx, [rip+pattab]
        mov     eax, [rdx+rax*4]
        lea     r14, [rip+patdata]
        add     r14, rax
        mov     ebp, ROWS
.Lrow:  call    parse_row
        xor     ebx, ebx
.Ltick: mov     [rip+tick], ebx
        call    do_tick
        call    render_tick
        add     r12, TICK*8
        inc     ebx
        cmp     ebx, SPEED
        jb      .Ltick
        dec     ebp
        jnz     .Lrow
        inc     r13
        cmp     r13, r15
        jb      .Lord
        call    master
        pop     r15
        pop     r14
        pop     r13
        pop     r12
        pop     rbp
        pop     rbx
        ret

# xmm0 -> tanh-ish(xmm0)      clobbers xmm1, xmm2
softclip:
        maxss   xmm0, [rip+FM3]
        minss   xmm0, [rip+F3]
        movaps  xmm1, xmm0
        mulss   xmm1, xmm1                      # x^2
        movaps  xmm2, xmm1
        addss   xmm1, [rip+F27]                 # 27 + x^2
        mulss   xmm0, xmm1
        mulss   xmm2, [rip+F9]
        addss   xmm2, [rip+F27]                 # 27 + 9x^2
        divss   xmm0, xmm2
        ret

# ---------------------------------------------------------------------------
#  main
# ---------------------------------------------------------------------------
main:
        push    rbp
        push    rbx
        push    r12
        push    r13
        push    r14
        push    r15
        sub     rsp, 8

        xor     ebx, ebx                        # mode char
        cmp     edi, 2
        jb      1f
        mov     rax, [rsi+8]
        movzx   ebx, byte ptr [rax+1]
1:
        mov     edi, NSAMP*2
        mov     esi, 4
        call    calloc
        mov     [rip+musbuf], rax
        lea     rdi, [rip+msg_gen]
        call    puts
        call    synth

        cmp     bl, 'o'
        je      2f
        cmp     bl, 'v'                         # -v: wav first, ffmpeg muxes it
        jne     .Lplay
2:      lea     rdi, [rip+wavname]
        lea     rsi, [rip+wbmode]
        call    fopen
        mov     r12, rax
        lea     rdi, [rip+wavhdr]
        mov     esi, 1
        mov     edx, 44
        mov     rcx, r12
        call    fwrite
        mov     rdi, [rip+musbuf]
        mov     esi, 8
        mov     edx, NSAMP
        mov     rcx, r12
        call    fwrite
        mov     rdi, r12
        call    fclose
        lea     rdi, [rip+msg_wav]
        call    puts
        cmp     bl, 'o'
        jne     .Lplay
        xor     eax, eax
        jmp     .Lexit

.Lplay:
        lea     rdi, [rip+nvjson]               # only if the NVIDIA driver exists
        xor     esi, esi                        # F_OK
        call    access
        test    eax, eax
        jnz     1f
        lea     rdi, [rip+env1n]
        lea     rsi, [rip+env1v]
        xor     edx, edx
        call    setenv
        lea     rdi, [rip+env2n]
        lea     rsi, [rip+env2v]
        xor     edx, edx
        call    setenv
        lea     rdi, [rip+env3n]
        lea     rsi, [rip+env3v]
        xor     edx, edx
        call    setenv
1:      mov     edi, 0x30                       # SDL_INIT_VIDEO | SDL_INIT_AUDIO
        call    SDL_Init
        mov     edi, 5                          # SDL_GL_DOUBLEBUFFER
        mov     esi, 1
        call    SDL_GL_SetAttribute

        lea     rdi, [rip+title]
        mov     esi, 0x2FFF0000                 # SDL_WINDOWPOS_CENTERED
        mov     edx, 0x2FFF0000
        mov     ecx, 1280
        mov     r8d, 720
        mov     r9d, 0x1003                     # OPENGL | FULLSCREEN_DESKTOP
        cmp     bl, 'w'
        jne     1f
        mov     r9d, 0x22                       # OPENGL | RESIZABLE
1:      cmp     bl, 'v'
        jne     1f
        mov     ecx, 1920
        mov     r8d, 1080
        mov     r9d, 0x0A                       # OPENGL | HIDDEN
1:      call    SDL_CreateWindow
        test    rax, rax
        jz      .Lsdlerr
        mov     [rip+win], rax
        mov     rdi, rax
        call    SDL_GL_CreateContext
        test    rax, rax
        jz      .Lsdlerr
        mov     edi, 1
        call    SDL_GL_SetSwapInterval
        xor     edi, edi
        call    SDL_ShowCursor

        # ---- shaders: the scene, and the post pass (CRT)
        lea     rdi, [rip+srcptr]
        call    mkprog
        mov     [rip+prog], eax
        mov     edi, eax
        lea     rsi, [rip+uname]
        call    glGetUniformLocation
        mov     [rip+uloc], eax
        lea     rdi, [rip+postptr]
        call    mkprog
        mov     [rip+pprog], eax
        mov     edi, eax
        lea     rsi, [rip+uname]
        call    glGetUniformLocation
        mov     [rip+puloc], eax
        mov     edi, 1
        lea     rsi, [rip+fbo]
        call    glGenFramebuffers
        mov     edi, 1
        lea     rsi, [rip+tex]
        call    glGenTextures
        call    mkfbo

        # warm-up frame so the driver finishes compiling before music starts
        call    draw_black
        cmp     bl, 'v'
        je      .Lvideo

        # ---- audio
        xor     edi, edi
        xor     esi, esi
        lea     rdx, [rip+aspec]
        xor     ecx, ecx
        xor     r8d, r8d
        call    SDL_OpenAudioDevice
        mov     [rip+adev], eax
        mov     edi, eax
        mov     rsi, [rip+musbuf]
        mov     edx, NSAMP*8
        call    SDL_QueueAudio
        mov     edi, [rip+adev]
        xor     esi, esi
        call    SDL_PauseAudioDevice

        call    SDL_GetPerformanceFrequency
        cvtsi2sd xmm0, rax
        movsd   [rip+pfreq], xmm0
        call    SDL_GetPerformanceCounter
        mov     [rip+t0], rax

.Lframe:
        lea     rdi, [rip+event]
        call    SDL_PollEvent
        test    eax, eax
        jz      .Ldraw
        mov     eax, [rip+event]
        cmp     eax, 0x100                      # SDL_QUIT
        je      .Lquit
        cmp     eax, 0x300                      # SDL_KEYDOWN
        jne     .Lframe
        cmp     dword ptr [rip+event+20], 27    # SDLK_ESCAPE
        je      .Lquit
        jmp     .Lframe
.Ldraw:
        call    SDL_GetPerformanceCounter
        sub     rax, [rip+t0]
        cvtsi2sd xmm0, rax
        divsd   xmm0, [rip+pfreq]
        cvtsd2ss xmm0, xmm0
        comiss  xmm0, [rip+FEND]
        jae     .Lquit
        call    draw
        jmp     .Lframe

# ---- -v: render every frame at t = n/60 into an offscreen 1080p target and
#      pipe the raw pixels to ffmpeg, which muxes them with ht-02.wav
.Lvideo:
        lea     rdi, [rip+msg_vid0]
        call    puts
        mov     edi, 1
        lea     rsi, [rip+ofbo]
        call    glGenFramebuffers
        mov     edi, 1
        lea     rsi, [rip+orbo]
        call    glGenRenderbuffers
        mov     edi, 0x8D41                     # GL_RENDERBUFFER
        mov     esi, [rip+orbo]
        call    glBindRenderbuffer
        mov     edi, 0x8D41
        mov     esi, 0x8058                     # GL_RGBA8
        mov     edx, 1920
        mov     ecx, 1080
        call    glRenderbufferStorage
        mov     edi, 0x8D40                     # GL_FRAMEBUFFER
        mov     esi, [rip+ofbo]
        call    glBindFramebuffer
        mov     edi, 0x8D40
        mov     esi, 0x8CE0                     # GL_COLOR_ATTACHMENT0
        mov     edx, 0x8D41
        mov     ecx, [rip+orbo]
        call    glFramebufferRenderbuffer
        mov     dword ptr [rip+vmode], 1
        mov     edi, 1920*1080*3
        call    malloc
        mov     r12, rax
        lea     rdi, [rip+ffcmd]
        lea     rsi, [rip+wmode]
        call    popen
        test    rax, rax
        jz      .Lsdlerr
        mov     r13, rax
        xor     r14d, r14d                      # frame number
.Lvframe:
        cvtsi2ss xmm0, r14d
        mulss   xmm0, [rip+FINV60]
        comiss  xmm0, [rip+FEND]
        jae     .Lvdone
        call    draw                            # leaves the video target bound
        mov     [rsp], r12                      # 7th argument: pixel buffer
        xor     edi, edi
        xor     esi, esi
        mov     edx, 1920
        mov     ecx, 1080
        mov     r8d, 0x1907                     # GL_RGB
        mov     r9d, 0x1401                     # GL_UNSIGNED_BYTE
        call    glReadPixels
        mov     rdi, r12
        mov     esi, 1
        mov     edx, 1920*1080*3
        mov     rcx, r13
        call    fwrite
        inc     r14d
        jmp     .Lvframe
.Lvdone:
        mov     rdi, r13
        call    pclose
        lea     rdi, [rip+msg_vid]
        call    puts
        jmp     .Lquit

.Lsdlerr:
        call    SDL_GetError
        mov     rdi, rax
        call    puts
        mov     eax, 1
        jmp     .Lexit
.Lquit:
        call    SDL_Quit
        xor     eax, eax
.Lexit:
        add     rsp, 8
        pop     r15
        pop     r14
        pop     r13
        pop     r12
        pop     rbx
        pop     rbp
        ret

# rdi = address of a source pointer -> eax = linked program
# (prints the log and exits on a compile error)
mkprog:
        push    rbx
        push    r12
        push    r13
        mov     r13, rdi
        mov     edi, 0x8B30                     # GL_FRAGMENT_SHADER
        call    glCreateShader
        mov     r12d, eax
        mov     edi, r12d
        mov     esi, 1
        mov     rdx, r13
        xor     ecx, ecx
        call    glShaderSource
        mov     edi, r12d
        call    glCompileShader
        mov     edi, r12d
        mov     esi, 0x8B81                     # GL_COMPILE_STATUS
        lea     rdx, [rip+status]
        call    glGetShaderiv
        cmp     dword ptr [rip+status], 0
        jne     1f
        mov     edi, r12d
        mov     esi, 4096
        xor     edx, edx
        lea     rcx, [rip+logbuf]
        call    glGetShaderInfoLog
        lea     rdi, [rip+logbuf]
        call    puts
        mov     edi, 1
        call    exit
1:      call    glCreateProgram
        mov     ebx, eax
        mov     edi, ebx
        mov     esi, r12d
        call    glAttachShader
        mov     edi, ebx
        call    glLinkProgram
        mov     eax, ebx
        pop     r13
        pop     r12
        pop     rbx
        ret

# the scene target: a fixed 320x180 RGBA8 texture behind fbo. Magnified with
# GL_NEAREST (the hard pixel upscale), minified through mipmaps (the CRT glow)
mkfbo:
        sub     rsp, 40                         # 3 stack args, aligned
        mov     edi, 0x0DE1                     # GL_TEXTURE_2D
        mov     esi, [rip+tex]
        call    glBindTexture
        mov     qword ptr [rsp], 0x1908         # GL_RGBA
        mov     qword ptr [rsp+8], 0x1401       # GL_UNSIGNED_BYTE
        mov     qword ptr [rsp+16], 0           # no pixels
        mov     edi, 0x0DE1
        xor     esi, esi
        mov     edx, 0x8058                     # GL_RGBA8
        mov     ecx, SCW
        mov     r8d, SCH
        xor     r9d, r9d
        call    glTexImage2D
        mov     edi, 0x0DE1
        mov     esi, 0x2801                     # GL_TEXTURE_MIN_FILTER
        mov     edx, 0x2703                     # GL_LINEAR_MIPMAP_LINEAR
        call    glTexParameteri
        mov     edi, 0x0DE1
        mov     esi, 0x2800                     # GL_TEXTURE_MAG_FILTER
        mov     edx, 0x2600                     # GL_NEAREST
        call    glTexParameteri
        mov     edi, 0x0DE1
        mov     esi, 0x2802                     # GL_TEXTURE_WRAP_S
        mov     edx, 0x812F                     # GL_CLAMP_TO_EDGE
        call    glTexParameteri
        mov     edi, 0x0DE1
        mov     esi, 0x2803                     # GL_TEXTURE_WRAP_T
        mov     edx, 0x812F
        call    glTexParameteri
        mov     edi, 0x8D40                     # GL_FRAMEBUFFER
        mov     esi, [rip+fbo]
        call    glBindFramebuffer
        mov     edi, 0x8D40
        mov     esi, 0x8CE0                     # GL_COLOR_ATTACHMENT0
        mov     edx, 0x0DE1
        mov     ecx, [rip+tex]
        xor     r8d, r8d
        call    glFramebufferTexture2D
        add     rsp, 40
        ret

# draw one frame at t = 0
draw_black:
        xorps   xmm0, xmm0
# draw one frame at time xmm0: the scene at 320x180 into the FBO, then the
# CRT post pass up to the window (or the video target)
draw:
        push    rbx
        sub     rsp, 16                         # saved time
        movss   [rsp], xmm0
        mov     rdi, [rip+win]
        lea     rsi, [rip+ww]
        lea     rdx, [rip+wh]
        call    SDL_GL_GetDrawableSize
        cmp     dword ptr [rip+vmode], 0
        je      1f
        mov     dword ptr [rip+ww], 1920
        mov     dword ptr [rip+wh], 1080
1:      cmp     dword ptr [rip+wh], 0
        je      .Ldone                          # minimized
        # pass 1: the scene into the 320x180 texture
        mov     edi, 0x8D40                     # GL_FRAMEBUFFER
        mov     esi, [rip+fbo]
        call    glBindFramebuffer
        xor     edi, edi
        xor     esi, esi
        mov     edx, SCW
        mov     ecx, SCH
        call    glViewport
        mov     edi, [rip+prog]
        call    glUseProgram
        mov     edi, [rip+uloc]
        movss   xmm0, [rsp]
        mov     eax, SCW
        cvtsi2ss xmm1, eax
        mov     eax, SCH
        cvtsi2ss xmm2, eax
        xorps   xmm3, xmm3
        call    glUniform4f
        mov     edi, -1
        mov     esi, -1
        mov     edx, 1
        mov     ecx, 1
        call    glRecti
        # pass 2: mipmaps for the glow, then the CRT pass up to the window
        mov     edi, 0x8D40
        mov     esi, [rip+ofbo]                 # 0, or the video target
        call    glBindFramebuffer
        mov     edi, 0x0DE1                     # GL_TEXTURE_2D
        mov     esi, [rip+tex]
        call    glBindTexture
        mov     edi, 0x0DE1
        call    glGenerateMipmap
        xor     edi, edi
        xor     esi, esi
        mov     edx, [rip+ww]
        mov     ecx, [rip+wh]
        call    glViewport
        mov     edi, [rip+pprog]
        call    glUseProgram
        mov     edi, [rip+puloc]
        movss   xmm0, [rsp]
        cvtsi2ss xmm1, dword ptr [rip+ww]
        cvtsi2ss xmm2, dword ptr [rip+wh]
        xorps   xmm3, xmm3
        call    glUniform4f
        mov     edi, -1
        mov     esi, -1
        mov     edx, 1
        mov     ecx, 1
        call    glRecti
        cmp     dword ptr [rip+vmode], 0
        jne     .Ldone
        mov     rdi, [rip+win]
        call    SDL_GL_SwapWindow
.Ldone:
        add     rsp, 16
        pop     rbx
        ret

        .section .note.GNU-stack,"",@progbits
