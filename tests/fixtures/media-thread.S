.syntax unified
.arch armv7-a
.arm
.text
.global main
@ A thread that uses CoreMedia functions and an AVFoundation class whose code loads on first use.
main:
    push {r4, lr}
    movw r4, #0x9000
    add r0, r4, #0x200
    mov r1, #0
    adr r2, worker
    mov r3, #0
    ldr r12, [r4]
    blx r12                      @ pthread_create(&thread, NULL, worker, NULL)
    cmp r0, #0
    movne r0, #99
    popne {r4, pc}
    ldr r0, [r4, #0x200]
    add r1, r4, #0x204
    ldr r12, [r4, #4]
    blx r12                      @ pthread_join(thread, &result)
    ldr r0, [r4, #0x204]
    pop {r4, pc}
    .org 0x100
    bx lr                        @ Mach-O initializer
worker:
    push {r4-r7, lr}
    sub sp, sp, #4
    movw r4, #0x9000
    ldr r12, [r4, #12]
    blx r12                      @ CMClockGetHostTimeClock()
    mov r1, r0
    mov r0, #0
    add r2, r4, #0x210
    ldr r12, [r4, #16]
    blx r12                      @ CMTimebaseCreateWithMasterClock(NULL, clock, &timebase)
    cmp r0, #0
    movne r0, #1
    bne done
    ldr r0, [r4, #0x210]
    mov r1, #0
    movw r2, #0
    movt r2, #0x3ff0
    ldr r12, [r4, #20]
    blx r12                      @ CMTimebaseSetRate(timebase, 1.0)
    mov r0, #500
    ldr r12, [r4, #8]
    blx r12                      @ usleep(500)
    ldr r0, [r4, #0x210]
    ldr r12, [r4, #24]
    blx r12                      @ CMTimebaseGetRate(timebase)
    movw r2, #0
    movt r2, #0x3ff0
    cmp r1, r2
    movne r0, #2
    bne done
    adr r0, class
    ldr r12, [r4, #28]
    blx r12                      @ objc_getClass("AVSpeechUtterance")
    mov r5, r0
    adr r0, new
    ldr r12, [r4, #32]
    blx r12                      @ sel_registerName("new")
    mov r1, r0
    mov r0, r5
    ldr r12, [r4, #36]
    blx r12                      @ [AVSpeechUtterance new]
    mov r5, r0
    adr r0, rate
    ldr r12, [r4, #32]
    blx r12
    mov r1, r0
    mov r0, r5
    ldr r12, [r4, #36]
    blx r12                      @ [utterance rate]
    cmp r0, #0x3f000000
    movne r0, #3
    moveq r0, #0
done:
    add sp, sp, #4
    pop {r4-r7, pc}
.balign 4
class: .asciz "AVSpeechUtterance"
.balign 4
new: .asciz "new"
.balign 4
rate: .asciz "rate"
