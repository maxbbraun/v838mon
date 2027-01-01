;; The first plane in memory holds the previous slab's last decoded plane.
;; Add 16 byte differences at a time, wrapping each lane independently.
;; Rebuild with wat2wasm --debug-names web/deltas.wat -o web/deltas.wasm
(module
  (import "js" "mem" (memory 1))
  (func (export "add") (param $stride i32) (param $length i32)
    (local $i i32)
    (loop $next
      (v128.store (i32.add (local.get $i) (local.get $stride))
        (i8x16.add
          (v128.load (local.get $i))
          (v128.load (i32.add (local.get $i) (local.get $stride)))))
      (br_if $next
        (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 16)))
                  (local.get $length))))))
