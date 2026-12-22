/**
 * Symbol names for the IoG SPC700 engine builds.
 *
 * Names are inferred from the handler bodies (and the N-SPC command lineage the
 * engine shares); they are descriptive labels, not recovered original symbols.
 * Unnamed targets fall back to sub_XXXX / loc_XXXX in the disassembler.
 */

/** Command opcode -> role. */
export const OPCODE_NAMES = {
  0xe0: 'SetInstrument',
  0xe1: 'SetPan',
  0xe2: 'PanSlide',
  0xe3: 'VibratoOn',
  0xe4: 'VibratoOff',
  0xe5: 'SetSongVolume',
  0xe6: 'SongVolumeSlide',
  0xe7: 'SetTempo',
  0xe8: 'TempoSlide',
  0xe9: 'GlobalTranspose',
  0xea: 'ChannelTranspose',
  0xeb: 'TremoloOn',
  0xec: 'TremoloOff',
  0xed: 'SetChannelVolume',
  0xee: 'ChannelVolumeSlide',
  0xef: 'CallSubroutine',
  0xf0: 'VibratoFade',
  0xf1: 'PitchEnvelopeTo',
  0xf2: 'PitchEnvelopeFrom',
  0xf3: 'PitchEnvelopeOff',
  0xf4: 'FineTune',
  0xf5: 'EchoOn',
  0xf6: 'EchoOff',
  0xf7: 'SetEchoParams',
  0xf8: 'EchoVolumeSlide',
  0xf9: 'PitchSlide',
  0xfa: 'SetPercussionBase',
  0xff: 'SetAdsr', // US only
};

/** Per-variant address -> name. */
export const NAMES = {
  us: {
    0x0504: 'SyncPort',
    0x05fe: 'WriteDspVoiceMasked',
    0x0606: 'WriteDsp',
    0x060b: 'ReadWord',
    0x0619: 'CmdFadeOut',
    0x0622: 'ClearAramTail',
    0x0636: 'CmdStop',
    0x067f: 'CmdF2',
    0x06c2: 'ProcessPortCommand',
    0x0738: 'MusicTick',
    0x0893: 'ReadSeqByte',
    0x0a76: 'SetEchoDelay',
    0x0b2d: 'ComputeSlideStep',
    0x0d63: 'UpdateVoice',
    0x0e87: 'SfxTick',
    0x0eca: 'SfxStartScript',
    0x0f30: 'SfxVoiceStep',
  },
  jp: {
    0x04bd: 'SyncPort',
    0x05b7: 'WriteDspVoiceMasked',
    0x05bf: 'WriteDsp',
    0x05c4: 'ReadWord',
    0x05d2: 'CmdFadeOut',
    0x05db: 'ClearAramTail',
    0x05ef: 'CmdStop',
    0x0605: 'CmdMute',
    0x0641: 'ProcessPortCommand',
    0x06b2: 'MusicTick',
    0x0813: 'ReadSeqByte',
    0x09e9: 'SetEchoDelay',
    0x0a78: 'ComputeSlideStep',
    0x0c81: 'UpdateVoice',
    0x0df0: 'SfxTick',
    0x0e64: 'SfxStartScript',
    0x0ec9: 'SfxVoiceStep',
  },
};
