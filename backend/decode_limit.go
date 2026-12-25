package main

// Bounds concurrent full-size decodes; a 40-megapixel image can need over 160 MB.
// Backup restore already decodes one image at a time under the advisory lock in atomic.
// It must not acquire a slot: uploads hold theirs while waiting for that lock.
var decodeSem = make(chan struct{}, 2)

func acquireDecode() func() {
	decodeSem <- struct{}{}
	return func() { <-decodeSem }
}
