/* mach_msg_server(demux, max_size, rcv_name, options): receives, lets the demultiplexer answer and
   sends the reply. It calls guest code between waits, so it is guest code itself. iOS lets callees
   change r9. */
.syntax unified
.cpu cortex-a15
.arm
.text
.equ MAX_TRAILER_BYTES, 68
.equ BUFFER_ALIGNMENT_MASK, 15
.equ COMPLEX, 0x80000000
.equ DISPOSITION_MASK, 0x1f
.equ MOVE_SEND_ONCE, 18
.equ SEND, 1
.equ RECEIVE, 2
.equ SEND_TIMEOUT, 0x10
.equ NO_REPLY, 305
.equ SEND_INVALID_DEST_LOW, 3
.equ SEND_TIMED_OUT_LOW, 4
.equ MACH_SEND_HIGH, 0x1000
.equ RESOURCE_SHORTAGE, 6
.equ MESSAGE_SIZE, 4
.equ REMOTE_PORT, 8
.equ RETURN_CODE, 32
.equ ONCE, 12
.equ FRAME_BYTES, 20
.global retrove_mach_msg_server_once
retrove_mach_msg_server_once:
 mov ip, #1
 b .Lserver
.global retrove_mach_msg_server
retrove_mach_msg_server:
 mov ip, #0
.Lserver:
 push {r4-r11, lr}
 add r7, sp, #12
 sub sp, sp, #FRAME_BYTES
 str ip, [sp, #ONCE]
 mov r4, r0
 mov r6, r2
 mov r8, r3
 add r5, r1, #(MAX_TRAILER_BYTES + BUFFER_ALIGNMENT_MASK)
 bic r5, r5, #BUFFER_ALIGNMENT_MASK
 mov r0, #2
 mov r1, r5
 ldr ip, .Lcalloc_call
 blx ip
 movs r11, r0
 moveq r0, #RESOURCE_SHORTAGE
 beq .Lreturn
 add r10, r11, r5
 mov ip, #0
/* mach_msg never gets a timeout or a notification port. */
 str ip, [sp, #4]
 str ip, [sp, #8]
.Lreceive:
 mov r0, r11
 orr r1, r8, #RECEIVE
 mov r2, #0
 mov r3, r5
 str r6, [sp]
 ldr ip, .Lmessage_call
 blx ip
 cmp r0, #0
 bne .Ldone
 mov r0, r11
 mov r1, r10
 blx r4
 ldr r1, [r10]
 tst r1, #COMPLEX
 bne .Lreply
 ldr r2, [r10, #RETURN_CODE]
 movw r3, #NO_REPLY
 cmn r2, r3
 beq .Lsent
.Lreply:
 ldr r2, [r10, #REMOTE_PORT]
 cmp r2, #0
 beq .Lsent
 and r1, r1, #DISPOSITION_MASK
 cmp r1, #MOVE_SEND_ONCE
 orr r1, r8, #SEND
 orrne r1, r1, #SEND_TIMEOUT
 mov r0, r10
 ldr r2, [r10, #MESSAGE_SIZE]
 mov r3, #0
 str r3, [sp]
 ldr ip, .Lmessage_call
 blx ip
 movw r1, #SEND_INVALID_DEST_LOW
 movt r1, #MACH_SEND_HIGH
 cmp r0, r1
 addne r1, r1, #(SEND_TIMED_OUT_LOW - SEND_INVALID_DEST_LOW)
 cmpne r0, r1
 moveq r0, #0
 cmp r0, #0
 bne .Ldone
.Lsent:
 mov r0, #0
 ldr r1, [sp, #ONCE]
 cmp r1, #0
 beq .Lreceive
.Ldone:
 mov r4, r0
 mov r0, r11
 ldr ip, .Lfree_call
 blx ip
 mov r0, r4
.Lreturn:
 add sp, sp, #FRAME_BYTES
 pop {r4-r11, pc}
.global retrove_server_message
retrove_server_message:
.Lmessage_call:
 .word 0
.global retrove_server_calloc
retrove_server_calloc:
.Lcalloc_call:
 .word 0
.global retrove_server_free
retrove_server_free:
.Lfree_call:
 .word 0
