?BANK 00

AlphaMain {
    LDA #$01                 ; {33000}
    STA $10                  ; {33002} stores the flag
    RTL                      ; {33004}
  AlphaLoop:
    BRA AlphaLoop            ; {33005}
}
