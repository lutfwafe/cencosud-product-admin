import { Injectable, inject } from '@angular/core';

// ===== Firebase =====
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, sendPasswordResetEmail } from 'firebase/auth';
import { User } from '../models/user.model';
import { AngularFirestore } from '@angular/fire/compat/firestore';
import { getFirestore, setDoc, doc, getDoc } from '@angular/fire/firestore';
import { Utils } from './utils';

@Injectable({
  providedIn: 'root',
})
export class FirebaseService {

  auth = inject(AngularFireAuth);
  firestore = inject(AngularFirestore);
  utilsSvc = inject(Utils);



  //===== Autenticacion =====

  getAuth() {
    return getAuth();
  }

  //== Acceder ==
  signIn(user: User) {
    return signInWithEmailAndPassword(getAuth(), user.email, user.password);
  }

  //== Crear usuario ==
  signUp(user: User) {
    return createUserWithEmailAndPassword(getAuth(), user.email, user.password);
  }

  //== Actualizar usuario ==
  updateUser(displayName: string) {
    return updateProfile(getAuth().currentUser, { displayName })
  }
  //==== Enviar mail para restablecer contraseña ====
  sendRecoveryEmail(email: string) {
    return sendPasswordResetEmail(getAuth(), email);
  }

  //==== Cerrar sesion ====
  signOut() {
    getAuth().signOut();
    localStorage.removeItem('user');
    this.utilsSvc.routerLink('/auth');
  }



  // =========== Base de datos ===========


  // ===== Setear un documento ====
  setDocument(path: string, data: any) {
    return setDoc(doc(getFirestore(), path), data);
  }

  //===== Obtener documento =====
  async getDocument(path: string) {
    return (await getDoc(doc(getFirestore(), path))).data();
  }


}
