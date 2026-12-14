/* D1s 的 SID 寄存器必须以 32 位宽度读取，FEL 的字节复制会丢失数据。 */
.option norvc
.text
lui t1, 0x400
csrs 0x7c0, t1
li t1, 0x30013
csrs 0x7c2, t1
li t0, 0x03006200
li t1, 0x45080
.rept 4
lw t2, 0(t0)
sw t2, 0(t1)
addi t0, t0, 4
addi t1, t1, 4
.endr
ret
