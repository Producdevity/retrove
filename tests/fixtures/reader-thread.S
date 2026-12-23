.syntax unified
.arch armv7-a
.arm
.text
.global main
.macro call to                   @ bl would leave a relocation
    adr r12, \to
    blx r12
.endm
@ A thread that reads a sound file of the bundle with AVAssetReader and counts its frames.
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
class:                           @ the class named at r0
    ldr r12, [r4, #8]
    bx r12
send:                            @ [r0 selector(r1) r2 r3]
    push {r0, r2, r3, lr}
    mov r0, r1
    ldr r12, [r4, #12]
    blx r12                      @ sel_registerName
    mov r1, r0
    pop {r0, r2, r3, lr}
    ldr r12, [r4, #16]
    bx r12                       @ objc_msgSend
string:                          @ an NSString of the text at r0
    push {r5, lr}
    mov r5, r0
    adr r0, NSString
    call class
    adr r1, stringWithUTF8String
    mov r2, r5
    call send
    pop {r5, pc}
worker:
    push {r4-r9, lr}
    sub sp, sp, #4
    movw r4, #0x9000
    adr r0, a
    call string
    mov r5, r0
    adr r0, wav
    call string
    mov r6, r0
    adr r0, NSBundle
    call class
    adr r1, mainBundle
    call send
    adr r1, URLForResource
    mov r2, r5
    mov r3, r6
    call send
    mov r5, r0
    adr r0, AVURLAsset
    call class
    adr r1, URLAssetWithURL
    mov r2, r5
    mov r3, #0
    call send
    mov r5, r0                   @ the asset
    adr r0, AVAssetReader
    call class
    adr r1, assetReaderWithAsset
    mov r2, r5
    mov r3, #0
    call send
    mov r6, r0                   @ the reader
    mov r0, r5
    adr r1, tracks
    call send
    adr r1, objectAtIndex
    mov r2, #0
    call send
    mov r5, r0
    adr r0, TrackOutput
    call class
    adr r1, outputWithTrack
    mov r2, r5
    mov r3, #0
    call send
    mov r7, r0                   @ the output
    mov r0, r6
    adr r1, addOutput
    mov r2, r7
    call send
    mov r0, r6
    adr r1, startReading
    call send
    cmp r0, #1
    movne r0, #1
    bne done
    mov r8, #0
next:
    mov r0, r7
    adr r1, copyNextSampleBuffer
    call send
    movs r9, r0
    beq ended
    ldr r12, [r4, #20]
    blx r12                      @ CMSampleBufferGetNumSamples(buffer)
    add r8, r8, r0
    mov r0, r9
    ldr r12, [r4, #24]
    blx r12                      @ CFRelease(buffer)
    b next
ended:
    mov r0, r6
    adr r1, status
    call send
    cmp r0, #2                   @ AVAssetReaderStatusCompleted
    movne r0, #2
    bne done
    movw r0, #20000
    cmp r8, r0
    movne r0, #3
    moveq r0, #0
done:
    add sp, sp, #4
    pop {r4-r9, pc}
.macro text name, value
.balign 4
\name: .asciz "\value"
.endm
text a, "a"
text wav, "wav"
text NSString, "NSString"
text stringWithUTF8String, "stringWithUTF8String:"
text NSBundle, "NSBundle"
text mainBundle, "mainBundle"
text URLForResource, "URLForResource:withExtension:"
text AVURLAsset, "AVURLAsset"
text URLAssetWithURL, "URLAssetWithURL:options:"
text AVAssetReader, "AVAssetReader"
text assetReaderWithAsset, "assetReaderWithAsset:error:"
text tracks, "tracks"
text objectAtIndex, "objectAtIndex:"
text TrackOutput, "AVAssetReaderTrackOutput"
text outputWithTrack, "assetReaderTrackOutputWithTrack:outputSettings:"
text addOutput, "addOutput:"
text startReading, "startReading"
text copyNextSampleBuffer, "copyNextSampleBuffer"
text status, "status"
